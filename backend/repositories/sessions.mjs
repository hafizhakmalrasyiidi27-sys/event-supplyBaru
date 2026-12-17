import { isValidUtcTimestamp } from "./utc-timestamp.mjs";

const PURPOSES = new Set(["LOGIN", "RESET"]);
// tokenHash adalah SHA-256 dalam heksadesimal huruf kecil (64 karakter).
const TOKEN_HASH = /^[0-9a-f]{64}$/;
const SESSION_WITH_USER =
  `SELECT s.session_id, s.user_id, s.purpose, s.expires_at, s.revoked_at,
          u.nama, u.email, u.role, u.status_akun
   FROM sessions s
   JOIN users u ON u.user_id = s.user_id`;

function idValid(nilai) {
  return Number.isSafeInteger(nilai) && nilai > 0;
}

function tokenHashValid(nilai) {
  return typeof nilai === "string" && TOKEN_HASH.test(nilai);
}

function petakan(baris) {
  if (!baris) return null;
  const sessionId = Number(baris.session_id);
  const userId = Number(baris.user_id);
  if (!idValid(sessionId) || !idValid(userId)) {
    throw new Error("ID session atau user dari database tidak valid");
  }
  return {
    sessionId,
    userId,
    purpose: baris.purpose,
    expiresAt: baris.expires_at,
    revokedAt: baris.revoked_at,
    user: {
      id: userId,
      name: baris.nama,
      email: baris.email,
      role: baris.role,
      statusAkun: baris.status_akun,
    },
  };
}

function periksaData(data) {
  if (data === null || typeof data !== "object") {
    throw new TypeError("Data session harus berupa objek");
  }
  const { userId, tokenHash, purpose, expiresAt } = data;
  if (!idValid(userId)) {
    throw new TypeError("userId tidak valid");
  }
  if (!tokenHashValid(tokenHash)) {
    throw new TypeError("tokenHash harus SHA-256 heksadesimal huruf kecil (64 karakter)");
  }
  if (!PURPOSES.has(purpose)) {
    throw new TypeError("purpose tidak valid");
  }
  if (!isValidUtcTimestamp(expiresAt)) {
    throw new TypeError("expiresAt harus UTC ISO 8601");
  }
}

export function createSessionsRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  const sisip = db.prepare(
    `INSERT INTO sessions (user_id, token_hash, purpose, expires_at)
     VALUES (?, ?, ?, ?)`
  );
  const cariHash = db.prepare(`${SESSION_WITH_USER} WHERE s.token_hash = ?`);
  const cariId = db.prepare(`${SESSION_WITH_USER} WHERE s.session_id = ?`);
  const cabutSatu = db.prepare(
    `UPDATE sessions SET revoked_at = ?
     WHERE session_id = ? AND revoked_at IS NULL`
  );
  const cabutSemua = db.prepare(
    `UPDATE sessions SET revoked_at = ?
     WHERE user_id = ? AND revoked_at IS NULL`
  );

  function createSession(data) {
    periksaData(data);
    const hasil = sisip.run(
      data.userId,
      data.tokenHash,
      data.purpose,
      data.expiresAt
    );
    const id = Number(hasil.lastInsertRowid);
    if (!idValid(id)) {
      throw new Error("ID session baru dari database tidak valid");
    }
    return id;
  }

  function findSessionByTokenHash(tokenHash) {
    if (!tokenHashValid(tokenHash)) return null;
    return petakan(cariHash.get(tokenHash));
  }

  function findSessionById(sessionId) {
    if (!idValid(sessionId)) return null;
    return petakan(cariId.get(sessionId));
  }

  function revokeSession(sessionId, timestamp) {
    if (!idValid(sessionId)) {
      throw new TypeError("sessionId tidak valid");
    }
    if (!isValidUtcTimestamp(timestamp)) {
      throw new TypeError("timestamp harus UTC ISO 8601");
    }
    return Number(cabutSatu.run(timestamp, sessionId).changes);
  }

  function revokeAllUserSessions(userId, timestamp) {
    if (!idValid(userId)) {
      throw new TypeError("userId tidak valid");
    }
    if (!isValidUtcTimestamp(timestamp)) {
      throw new TypeError("timestamp harus UTC ISO 8601");
    }
    return Number(cabutSemua.run(timestamp, userId).changes);
  }

  return {
    createSession,
    findSessionByTokenHash,
    findSessionById,
    revokeSession,
    revokeAllUserSessions,
  };
}
