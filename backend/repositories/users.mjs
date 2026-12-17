import { isValidUtcTimestamp } from "./utc-timestamp.mjs";

const ROLES = new Set(["ADMIN", "VENDOR", "STUDENT"]);
const ACCOUNT_STATUSES = new Set(["ACTIVE", "SUSPENDED"]);
const ADMIN_USER_COLUMNS =
  "u.user_id, u.nama, u.email, u.role, u.status_akun, u.created_at, u.last_login_at";

function idValid(nilai) {
  return Number.isSafeInteger(nilai) && nilai > 0;
}

// Huruf kecil ASCII saja, sesuai kontrak (COLLATE NOCASE di SQLite juga hanya ASCII).
function normalisasiEmail(email) {
  return email.replace(/[A-Z]/g, (huruf) => huruf.toLowerCase());
}

function petakan(baris, denganHash) {
  if (!baris) return null;
  const id = Number(baris.user_id);
  if (!idValid(id)) {
    throw new Error("ID user dari database tidak valid");
  }
  const user = {
    id,
    name: baris.nama,
    email: baris.email,
    role: baris.role,
    statusAkun: baris.status_akun,
  };
  return denganHash ? { ...user, passwordHash: baris.password_hash } : user;
}

// Kode hasil SQLite untuk pelanggaran UNIQUE biasa (SQLITE_CONSTRAINT_UNIQUE).
// Pelanggaran PRIMARY KEY memakai kode lain (1555), jadi tidak ikut terhitung.
const SQLITE_CONSTRAINT_UNIQUE = 2067;
const AWALAN_UNIQUE = "UNIQUE constraint failed: ";

// DUPLICATE_EMAIL hanya untuk UNIQUE yang tepat pada users.email:
// 1) error berasal dari SQLite (code ERR_SQLITE_ERROR) dengan errcode UNIQUE, dan
// 2) daftar kolom yang dilanggar persis ["users.email"].
// Pesan saja tidak cukup, dan constraint lain tidak boleh ikut terpetakan.
function emailKembar(error) {
  if (error?.code !== "ERR_SQLITE_ERROR") return false;
  if (error.errcode !== SQLITE_CONSTRAINT_UNIQUE) return false;
  const pesan = error.message;
  if (typeof pesan !== "string" || !pesan.startsWith(AWALAN_UNIQUE)) return false;
  const kolom = pesan.slice(AWALAN_UNIQUE.length).split(", ");
  return kolom.length === 1 && kolom[0] === "users.email";
}

function petakanAdmin(baris) {
  const id = Number(baris.user_id);
  if (!idValid(id)) {
    throw new Error("ID user dari database tidak valid");
  }

  return {
    id,
    name: baris.nama,
    email: baris.email,
    role: baris.role,
    accountStatus: baris.status_akun,
    createdAt: baris.created_at,
    lastLoginAt: baris.last_login_at,
  };
}

function buatFilterAdmin(filters) {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    throw new TypeError("Filter user admin harus berupa objek");
  }

  const { search, role, accountStatus, limit, offset } = filters;
  if (!idValid(limit) || limit > 100) throw new TypeError("limit tidak valid");
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new TypeError("offset tidak valid");
  }

  const kondisi = [];
  const parameter = [];

  if (search !== undefined) {
    if (typeof search !== "string" || /\p{Cc}/u.test(search)) {
      throw new TypeError("search tidak valid");
    }
    const kata = search.trim();
    if (kata.length === 0 || [...kata].length > 100) {
      throw new TypeError("search tidak valid");
    }
    // instr mencari substring literal. lower() SQLite bawaan melipat ASCII.
    kondisi.push("(instr(lower(nama), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0)");
    parameter.push(kata, kata);
  }

  if (role !== undefined) {
    if (!ROLES.has(role)) throw new TypeError("role tidak valid");
    kondisi.push("role = ?");
    parameter.push(role);
  }

  if (accountStatus !== undefined) {
    if (!ACCOUNT_STATUSES.has(accountStatus)) {
      throw new TypeError("accountStatus tidak valid");
    }
    kondisi.push("status_akun = ?");
    parameter.push(accountStatus);
  }

  const where = kondisi.length > 0 ? `WHERE ${kondisi.join(" AND ")}` : "";
  return { where, parameter: [...parameter, limit, offset] };
}

function periksaData(data) {
  if (data === null || typeof data !== "object") {
    throw new TypeError("Data user harus berupa objek");
  }
  const { name, email, passwordHash, phone, role } = data;
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("name tidak valid");
  }
  if (typeof email !== "string" || email.length === 0) {
    throw new TypeError("email tidak valid");
  }
  if (typeof passwordHash !== "string" || passwordHash.length === 0) {
    throw new TypeError("passwordHash tidak valid");
  }
  if (phone !== undefined && phone !== null && typeof phone !== "string") {
    throw new TypeError("phone tidak valid");
  }
  if (!ROLES.has(role)) {
    throw new TypeError("role tidak valid");
  }
}

export function createUsersRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  const cariEmail = db.prepare(
    `SELECT user_id, nama, email, password_hash, role, status_akun
     FROM users WHERE email = ?`
  );
  const cariId = db.prepare(
    `SELECT user_id, nama, email, role, status_akun
     FROM users WHERE user_id = ?`
  );
  const sisip = db.prepare(
    `INSERT INTO users (nama, email, password_hash, no_hp, role)
     VALUES (?, ?, ?, ?, ?)`
  );
  const ubahLogin = db.prepare(
    "UPDATE users SET last_login_at = ? WHERE user_id = ?"
  );
  const cariDetailAdmin = db.prepare(
    `SELECT ${ADMIN_USER_COLUMNS}, u.no_hp
     FROM users AS u WHERE u.user_id = ?`
  );
  const ubahStatus = db.prepare(
    `UPDATE users SET status_akun = ?
     WHERE user_id = ? AND status_akun = ? AND role IN ('STUDENT', 'VENDOR')`
  );

  function findUserByEmail(email) {
    if (typeof email !== "string" || email.length === 0) return null;
    return petakan(cariEmail.get(normalisasiEmail(email)), true);
  }

  function findUserById(userId) {
    if (!idValid(userId)) return null;
    return petakan(cariId.get(userId), false);
  }

  function createUser(data) {
    periksaData(data);
    const email = normalisasiEmail(data.email);

    let hasil;
    try {
      hasil = sisip.run(
        data.name,
        email,
        data.passwordHash,
        data.phone ?? null,
        data.role
      );
    } catch (error) {
      if (emailKembar(error)) {
        const duplikat = new Error("Email sudah terdaftar");
        duplikat.code = "DUPLICATE_EMAIL";
        throw duplikat;
      }
      throw error;
    }

    const id = Number(hasil.lastInsertRowid);
    if (!idValid(id)) {
      throw new Error("ID user baru dari database tidak valid");
    }
    return petakan(cariId.get(id), false);
  }

  function updateLastLogin(userId, timestamp) {
    if (!idValid(userId)) {
      throw new TypeError("userId tidak valid");
    }
    if (!isValidUtcTimestamp(timestamp)) {
      throw new TypeError("timestamp harus UTC ISO 8601");
    }
    return Number(ubahLogin.run(timestamp, userId).changes);
  }

  function listUsersForAdmin(filters) {
    const { where, parameter } = buatFilterAdmin(filters);
    // Satu statement SQLite memakai satu snapshot untuk count dan halaman.
    const hasil = db.prepare(
      `WITH filtered AS (
         SELECT user_id FROM users ${where}
       ),
       page_rows AS (
         SELECT user_id FROM filtered ORDER BY user_id DESC LIMIT ? OFFSET ?
       )
       SELECT ${ADMIN_USER_COLUMNS}, totals.total_items
       FROM (SELECT COUNT(*) AS total_items FROM filtered) AS totals
       LEFT JOIN page_rows ON 1 = 1
       LEFT JOIN users AS u ON u.user_id = page_rows.user_id
       ORDER BY page_rows.user_id DESC`
    ).all(...parameter);

    const { total_items: totalItems } = hasil[0];
    if (!Number.isSafeInteger(totalItems) || totalItems < 0) {
      throw new Error("Jumlah user dari database tidak valid");
    }
    // LEFT JOIN mempertahankan total saat halaman kosong.
    const rows = hasil[0].user_id === null ? [] : hasil.map(petakanAdmin);
    return { rows, totalItems };
  }

  function findUserDetailForAdmin(userId) {
    if (!idValid(userId)) return null;
    const baris = cariDetailAdmin.get(userId);
    if (!baris) return null;
    return { ...petakanAdmin(baris), phone: baris.no_hp };
  }

  function updateAccountStatus(userId, expectedStatus, nextStatus) {
    if (!idValid(userId)) throw new TypeError("userId tidak valid");
    if (!ACCOUNT_STATUSES.has(expectedStatus) || !ACCOUNT_STATUSES.has(nextStatus)) {
      throw new TypeError("Status akun tidak valid");
    }
    if (expectedStatus === nextStatus) return 0;
    return Number(ubahStatus.run(nextStatus, userId, expectedStatus).changes);
  }

  return {
    findUserByEmail,
    findUserById,
    createUser,
    updateLastLogin,
    listUsersForAdmin,
    findUserDetailForAdmin,
    updateAccountStatus,
  };
}
