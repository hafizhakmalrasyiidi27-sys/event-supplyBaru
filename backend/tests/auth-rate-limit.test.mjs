
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";

import {
  createAuthRateLimiters,
} from "../middleware/auth-rate-limit.mjs";

async function fixture(t, options = {}) {
  const app = express();

  app.set("trust proxy", false);
  app.use(express.json());

  const limiter = createAuthRateLimiters(options);

  app.post(
    "/login",
    limiter.login,
    (req, res) => res.json({ success: true })
  );

  app.post(
    "/register",
    limiter.register,
    (req, res) => res.json({ success: true })
  );

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  t.after(async () => {
    server.closeAllConnections();

    await new Promise((resolve, reject) => {
      server.close((error) =>
        error ? reject(error) : resolve()
      );
    });
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  return async function post(path, body, headers = {}) {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });

    return {
      status: response.status,
      retryAfter: response.headers.get("retry-after"),
      body: await response.json(),
    };
  };
}

test("rejects invalid configuration", () => {
  for (const options of [
    { maxKeys: 0 },
    { maxKeys: -1 },
    { maxKeys: 1.5 },
    { now: null },
  ]) {
    assert.throws(
      () => createAuthRateLimiters(options),
      TypeError
    );
  }
});

test("login pair limit normalizes ASCII email case", async (t) => {
  const post = await fixture(t, {
    now: () => 0,
  });

  for (let i = 0; i < 5; i += 1) {
    const response = await post("/login", {
      email: "Student@example.com",
    });

    assert.equal(response.status, 200);
  }

  const blocked = await post("/login", {
    email: "STUDENT@EXAMPLE.COM",
  });

  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, "RATE_LIMITED");
  assert.equal(blocked.retryAfter, "900");
});

test("login IP limit covers multiple emails", async (t) => {
  const post = await fixture(t, {
    now: () => 0,
  });

  for (let i = 0; i < 30; i += 1) {
    const response = await post("/login", {
      email: `student${i}@example.com`,
    });

    assert.equal(response.status, 200);
  }

  const blocked = await post("/login", {
    email: "different@example.com",
  });

  assert.equal(blocked.status, 429);
});

test("register limit is independent of login", async (t) => {
  const post = await fixture(t, {
    now: () => 0,
  });

  for (let i = 0; i < 10; i += 1) {
    const response = await post("/register", {
      email: `student${i}@example.com`,
    });

    assert.equal(response.status, 200);
  }

  const blocked = await post("/register", {
    email: "another@example.com",
  });

  assert.equal(blocked.status, 429);

  const login = await post("/login", {
    email: "another@example.com",
  });

  assert.equal(login.status, 200);
});

test("expired window resets the counter", async (t) => {
  let clock = 0;

  const post = await fixture(t, {
    now: () => clock,
  });

  const body = {
    email: "student@example.com",
  };

  for (let i = 0; i < 5; i += 1) {
    assert.equal(
      (await post("/login", body)).status,
      200
    );
  }

  clock = 899999;

  const blocked = await post("/login", body);

  assert.equal(blocked.status, 429);
  assert.equal(blocked.retryAfter, "1");

  clock = 900000;

  assert.equal(
    (await post("/login", body)).status,
    200
  );
});

test("missing email still counts toward the IP limit", async (t) => {
  const post = await fixture(t, {
    now: () => 0,
  });

  for (let i = 0; i < 30; i += 1) {
    assert.equal(
      (await post("/login", {})).status,
      200
    );
  }

  assert.equal(
    (await post("/login", {})).status,
    429
  );
});

test("untrusted forwarded IP cannot bypass the limit", async (t) => {
  const post = await fixture(t, {
    now: () => 0,
  });

  const body = {
    email: "student@example.com",
  };

  for (let i = 0; i < 5; i += 1) {
    const response = await post("/login", body, {
      "X-Forwarded-For": `192.0.2.${i + 1}`,
    });

    assert.equal(response.status, 200);
  }

  const blocked = await post("/login", body, {
    "X-Forwarded-For": "192.0.2.100",
  });

  assert.equal(blocked.status, 429);
});

test("bounded storage rejects new keys and recovers after expiry", async (t) => {
  let clock = 0;

  const post = await fixture(t, {
    maxKeys: 1,
    now: () => clock,
  });

  const first = {
    email: "first@example.com",
  };

  const second = {
    email: "second@example.com",
  };

  assert.equal(
    (await post("/login", first)).status,
    200
  );

  assert.equal(
    (await post("/login", second)).status,
    503
  );

  assert.equal(
    (await post("/login", first)).status,
    200
  );

  clock = 900000;

  assert.equal(
    (await post("/login", second)).status,
    200
  );
});