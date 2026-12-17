
import test from "node:test";
import assert from "node:assert/strict";

import {
  createPasswordWorkLimiter,
  PasswordWorkBusyError,
} from "../utils/password-work-limiter.mjs";

function gate() {
  let release;

  const promise = new Promise((resolve) => {
    release = resolve;
  });

  return { promise, release };
}

function busy(reason) {
  return (error) =>
    error instanceof PasswordWorkBusyError &&
    error.code === "AUTH_BUSY" &&
    error.reason === reason;
}

test("rejects invalid configuration", () => {
  for (const options of [
    { maxConcurrent: 0 },
    { maxConcurrent: 1.5 },
    { maxQueue: -1 },
    { queueTimeoutMs: 0 },
    { queueTimeoutMs: 2147483648 },
  ]) {
    assert.throws(
      () => createPasswordWorkLimiter(options),
      TypeError
    );
  }
});

test("returns work result and releases slot", async () => {
  const limiter = createPasswordWorkLimiter();

  assert.equal(
    await limiter.run(() => 42),
    42
  );

  assert.deepEqual(limiter.getStats(), {
    active: 0,
    queued: 0,
  });
});

test("rejects invalid work", async () => {
  const limiter = createPasswordWorkLimiter();

  await assert.rejects(
    limiter.run(null),
    TypeError
  );

  assert.deepEqual(limiter.getStats(), {
    active: 0,
    queued: 0,
  });
});

test("defaults allow only two active and four queued; excess is rejected", async () => {
  const limiter = createPasswordWorkLimiter();
  const hold = gate();
  let started = 0;

  const jobs = Array.from(
    { length: 6 },
    () =>
      limiter.run(async () => {
        started += 1;
        await hold.promise;
      })
  );

  try {
    await assert.rejects(
      limiter.run(() =>
        assert.fail("must not run")
      ),
      busy("QUEUE_FULL")
    );

    assert.equal(started, 2);

    assert.deepEqual(limiter.getStats(), {
      active: 2,
      queued: 4,
    });
  } finally {
    hold.release();
    await Promise.all(jobs);
  }

  assert.equal(started, 6);

  assert.deepEqual(limiter.getStats(), {
    active: 0,
    queued: 0,
  });
});

test("starts waiting work in FIFO order", async () => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
  });

  const hold = gate();
  const order = [];

  const first = limiter.run(
    () => hold.promise
  );

  const second = limiter.run(
    () => order.push(2)
  );

  const third = limiter.run(
    () => order.push(3)
  );

  hold.release();

  await Promise.all([
    first,
    second,
    third,
  ]);

  assert.deepEqual(order, [2, 3]);
});

test("queued timeout removes work without releasing running slot", async () => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
    maxQueue: 1,
    queueTimeoutMs: 20,
  });

  const hold = gate();
  const first = limiter.run(
    () => hold.promise
  );

  let ran = false;

  try {
    const waiting = limiter.run(() => {
      ran = true;
    });

    await assert.rejects(
      waiting,
      busy("QUEUE_TIMEOUT")
    );

    assert.deepEqual(limiter.getStats(), {
      active: 1,
      queued: 0,
    });

    const replacement = limiter.run(
      () => "ok"
    );

    hold.release();

    assert.equal(await replacement, "ok");
  } finally {
    hold.release();
    await first;
  }

  assert.equal(ran, false);

  assert.deepEqual(limiter.getStats(), {
    active: 0,
    queued: 0,
  });
});

test("sync throw releases slot and preserves original error", async () => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
  });

  const original = new Error("test failure");

  const first = limiter.run(() => {
    throw original;
  });

  const second = limiter.run(() => 7);

  await assert.rejects(
    first,
    (error) => error === original
  );

  assert.equal(await second, 7);
});

test("async rejection releases slot and preserves original error", async () => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
  });

  const original = new Error("test failure");

  const first = limiter.run(async () => {
    throw original;
  });

  const second = limiter.run(() => 8);

  await assert.rejects(
    first,
    (error) => error === original
  );

  assert.equal(await second, 8);
});

test("supports zero waiting slots", async () => {
  const limiter = createPasswordWorkLimiter({
    maxConcurrent: 1,
    maxQueue: 0,
  });

  const hold = gate();
  const first = limiter.run(
    () => hold.promise
  );

  try {
    await assert.rejects(
      limiter.run(() => 1),
      busy("QUEUE_FULL")
    );
  } finally {
    hold.release();
    await first;
  }
});