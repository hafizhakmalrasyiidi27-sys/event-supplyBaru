
import { createHash } from "node:crypto";
import { sendError } from "../utils/response.mjs";

const WINDOW_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

function createWindowGuard({ limit, maxKeys, now }) {
  const entries = new Map();
  let nextSweep = 0;

  function take(key) {
    const current = now();

    if (current >= nextSweep) {
      for (const [storedKey, entry] of entries) {
        if (entry.expiresAt <= current) {
          entries.delete(storedKey);
        }
      }

      nextSweep = current + SWEEP_INTERVAL_MS;
    }

    let entry = entries.get(key);

    if (entry && entry.expiresAt <= current) {
      entries.delete(key);
      entry = undefined;
    }

    if (!entry) {
      if (entries.size >= maxKeys) {
        return {
          allowed: false,
          reason: "CAPACITY",
        };
      }

      entry = {
        count: 0,
        expiresAt: current + WINDOW_MS,
      };

      entries.set(key, entry);
    }

    if (entry.count >= limit) {
      return {
        allowed: false,
        reason: "RATE_LIMIT",
        retryAfter: Math.max(
          1,
          Math.ceil((entry.expiresAt - current) / 1000)
        ),
      };
    }

    entry.count += 1;

    return { allowed: true };
  }

  return { take };
}

function rejectRequest(res, result) {
  res.set("Cache-Control", "no-store");

  if (result.reason === "CAPACITY") {
    return sendError(res, {
      status: 503,
      publicMessage: "Authentication temporarily unavailable",
      publicCode: "AUTH_BUSY",
    });
  }

  res.set("Retry-After", String(result.retryAfter));

  return sendError(res, {
    status: 429,
    publicMessage: "Too many authentication attempts",
    publicCode: "RATE_LIMITED",
  });
}

function emailFingerprint(email) {
  if (
    typeof email !== "string" ||
    email.length === 0 ||
    email.length > 254
  ) {
    return null;
  }

  const normalized = email.replace(
    /[A-Z]/g,
    (character) => character.toLowerCase()
  );

  return createHash("sha256")
    .update(normalized, "utf8")
    .digest("hex");
}

export function createAuthRateLimiters({
  maxKeys = 4096,
  now = () => performance.now(),
} = {}) {
  if (
    !Number.isSafeInteger(maxKeys) ||
    maxKeys < 1 ||
    typeof now !== "function"
  ) {
    throw new TypeError(
      "Invalid authentication rate limiter configuration"
    );
  }

  const loginIpGuard = createWindowGuard({
    limit: 30,
    maxKeys,
    now,
  });

  const loginPairGuard = createWindowGuard({
    limit: 5,
    maxKeys,
    now,
  });

  const registerIpGuard = createWindowGuard({
    limit: 10,
    maxKeys,
    now,
  });

  function login(req, res, next) {
    const ip = req.ip;

    if (typeof ip !== "string" || !ip) {
      return rejectRequest(res, {
        reason: "CAPACITY",
      });
    }

    const ipResult = loginIpGuard.take(ip);

    if (!ipResult.allowed) {
      return rejectRequest(res, ipResult);
    }

    const fingerprint = emailFingerprint(req.body?.email);

    if (fingerprint !== null) {
      const pairKey = `${ip}:${fingerprint}`;
      const pairResult = loginPairGuard.take(pairKey);

      if (!pairResult.allowed) {
        return rejectRequest(res, pairResult);
      }
    }

    return next();
  }

  function register(req, res, next) {
    const ip = req.ip;

    if (typeof ip !== "string" || !ip) {
      return rejectRequest(res, {
        reason: "CAPACITY",
      });
    }

    const result = registerIpGuard.take(ip);

    if (!result.allowed) {
      return rejectRequest(res, result);
    }

    return next();
  }

  return { login, register };
}
