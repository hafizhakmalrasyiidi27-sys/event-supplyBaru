import {
  validateCreateVendorProfile,
  validateUpdateVendorProfile,
} from "../utils/management-validation.mjs";
import { isValidUtcTimestamp } from "./utc-timestamp.mjs";

const VERIFICATION_STATUSES = new Set(["PENDING", "VERIFIED", "REJECTED", "SUSPENDED"]);
const ACCOUNT_STATUSES = new Set(["ACTIVE", "SUSPENDED"]);
const PROFILE_COLUMNS = {
  name: "nama_vendor",
  address: "alamat",
  description: "deskripsi",
  verificationEvidence: "bukti_supplier",
};
const APPROVAL_COLUMNS = {
  verificationStatus: "status_verifikasi",
  verifiedBy: "verified_by",
  verifiedAt: "verified_at",
};
const UPDATE_COLUMNS = { ...PROFILE_COLUMNS, ...APPROVAL_COLUMNS };
const VERIFICATION_FIELDS = { ...APPROVAL_COLUMNS, expectedStatus: null };

const LIST_COLUMNS = `v.vendor_id, v.nama_vendor, v.status_verifikasi, v.verified_at,
  u.user_id AS owner_id, u.nama AS owner_name, u.email AS owner_email,
  u.status_akun AS owner_status`;
const DETAIL_COLUMNS = `${LIST_COLUMNS}, v.user_id, v.alamat, v.deskripsi,
  v.bukti_supplier, v.verified_by, u.no_hp AS owner_phone, u.role AS owner_role`;
const VENDOR_WITH_OWNER = "FROM vendors AS v JOIN users AS u ON u.user_id = v.user_id";

function idValid(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function requireId(value) {
  if (!idValid(value)) throw new TypeError("ID vendor atau user tidak valid");
}

function readRowId(value) {
  const id = Number(value);
  if (!idValid(id)) throw new Error("ID dari database tidak valid");
  return id;
}

function listRow(row) {
  return {
    id: readRowId(row.vendor_id),
    name: row.nama_vendor,
    verificationStatus: row.status_verifikasi,
    owner: {
      id: readRowId(row.owner_id),
      name: row.owner_name,
      email: row.owner_email,
      accountStatus: row.owner_status,
    },
    verifiedAt: row.verified_at,
  };
}

function detailRow(row) {
  if (!row) return null;

  const item = listRow(row);
  return {
    ...item,
    userId: readRowId(row.user_id),
    address: row.alamat,
    description: row.deskripsi,
    verificationEvidence: row.bukti_supplier,
    verifiedBy: row.verified_by === null ? null : readRowId(row.verified_by),
    owner: { ...item.owner, phone: row.owner_phone, role: row.owner_role },
  };
}

function plainRecord(value) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function allowedKeys(value, allowed) {
  if (!plainRecord(value)) throw new TypeError("Data vendor harus berupa objek");
  const keys = Reflect.ownKeys(value);
  if (keys.length === 0 || keys.some(key => !Object.hasOwn(allowed, key))) {
    throw new TypeError("Field vendor tidak valid");
  }
  return keys;
}

function checkProfile(result) {
  if (result.errors.length > 0) throw new TypeError("Field profil vendor tidak valid");
  return result.data;
}

function checkApproval({ verificationStatus, verifiedBy, verifiedAt }) {
  if (verificationStatus !== undefined && !VERIFICATION_STATUSES.has(verificationStatus)) {
    throw new TypeError("Status verifikasi tidak valid");
  }
  if (verifiedBy !== undefined && verifiedBy !== null) requireId(verifiedBy);
  if (verifiedAt !== undefined && verifiedAt !== null && !isValidUtcTimestamp(verifiedAt)) {
    throw new TypeError("Waktu verifikasi harus UTC ISO 8601");
  }
}

function profileChanges(changes) {
  const keys = allowedKeys(changes, UPDATE_COLUMNS);
  const profile = {};
  const approval = {};

  for (const key of keys) {
    const value = changes[key];
    if (value === undefined) throw new TypeError("Nilai field vendor wajib diisi");
    if (Object.hasOwn(PROFILE_COLUMNS, key)) {
      profile[key] = value;
    } else {
      approval[key] = value;
    }
  }

  checkApproval(approval);
  const normalized = Object.keys(profile).length > 0
    ? checkProfile(validateUpdateVendorProfile(profile))
    : profile;
  return { ...normalized, ...approval };
}

function adminFilter(filters) {
  if (!plainRecord(filters)) throw new TypeError("Filter vendor harus berupa objek");
  const { search, verificationStatus, accountStatus, limit, offset } = filters;
  if (!idValid(limit) || limit > 100) throw new TypeError("limit tidak valid");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError("offset tidak valid");

  const clauses = [];
  const parameters = [];

  if (search !== undefined) {
    if (typeof search !== "string" || /\p{Cc}/u.test(search)) {
      throw new TypeError("search tidak valid");
    }
    const term = search.trim();
    if (term.length === 0 || [...term].length > 100) throw new TypeError("search tidak valid");
    clauses.push(`(instr(lower(v.nama_vendor), lower(?)) > 0
      OR instr(lower(u.nama), lower(?)) > 0
      OR instr(lower(u.email), lower(?)) > 0)`);
    parameters.push(term, term, term);
  }

  if (verificationStatus !== undefined) {
    if (!VERIFICATION_STATUSES.has(verificationStatus)) {
      throw new TypeError("Status verifikasi tidak valid");
    }
    clauses.push("v.status_verifikasi = ?");
    parameters.push(verificationStatus);
  }

  if (accountStatus !== undefined) {
    if (!ACCOUNT_STATUSES.has(accountStatus)) throw new TypeError("Status akun tidak valid");
    clauses.push("u.status_akun = ?");
    parameters.push(accountStatus);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return { where, parameters: [...parameters, limit, offset] };
}

function duplicateOwner(error) {
  return error?.code === "ERR_SQLITE_ERROR" &&
    error.errcode === 2067 &&
    error.message === "UNIQUE constraint failed: vendors.user_id";
}

export function createVendorManagementRepository(db, { reviewRevisions = false } = {}) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  const byOwner = db.prepare(`SELECT ${DETAIL_COLUMNS} ${VENDOR_WITH_OWNER} WHERE v.user_id = ?`);
  const revisionColumn = reviewRevisions ? ', v.review_revision' : '';
  const byId = db.prepare(`SELECT ${DETAIL_COLUMNS}${revisionColumn} ${VENDOR_WITH_OWNER} WHERE v.vendor_id = ?`);
  const insert = db.prepare(
    `INSERT INTO vendors (user_id, nama_vendor, alamat, deskripsi, bukti_supplier,
                          status_verifikasi, verified_by, verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const changeVerification = db.prepare(
    `UPDATE vendors SET status_verifikasi = ?, verified_by = ?, verified_at = ?
     WHERE vendor_id = ? AND status_verifikasi = ?${reviewRevisions ? ' AND review_revision = ?' : ''}`
  );

  function findByOwnerId(userId) {
    return idValid(userId) ? detailRow(byOwner.get(userId)) : null;
  }

  function findById(vendorId) {
    if (!idValid(vendorId)) return null;
    const row = byId.get(vendorId);
    const detail = detailRow(row);
    if (detail && reviewRevisions) detail.reviewRevision = row.review_revision;
    return detail;
  }

  function createProfile(userId, profile) {
    requireId(userId);
    allowedKeys(profile, PROFILE_COLUMNS);
    const { name, address, description, verificationEvidence } =
      checkProfile(validateCreateVendorProfile(profile));

    let result;
    try {
      result = insert.run(userId, name, address, description, verificationEvidence, "PENDING", null, null);
    } catch (error) {
      if (duplicateOwner(error)) {
        const conflict = new Error("Profil vendor sudah ada");
        conflict.code = "VENDOR_PROFILE_ALREADY_EXISTS";
        throw conflict;
      }
      throw error;
    }

    const row = findById(readRowId(result.lastInsertRowid));
    if (!row) throw new Error("Profil vendor baru tidak ditemukan");
    return row;
  }

  function updateProfile(vendorId, changes) {
    requireId(vendorId);
    const approved = profileChanges(changes);
    const keys = Object.keys(approved);
    // Semua identifier berasal dari allowlist, semua nilai memakai binding.
    const assignments = keys.map(key => `${UPDATE_COLUMNS[key]} = ?`).join(", ");
    return Number(db.prepare(`UPDATE vendors SET ${assignments} WHERE vendor_id = ?`)
      .run(...keys.map(key => approved[key]), vendorId).changes);
  }

  function updateVerification(vendorId, changes) {
    requireId(vendorId);
    const fields = reviewRevisions ? { ...VERIFICATION_FIELDS, expectedRevision: null } : VERIFICATION_FIELDS;
    const keys = allowedKeys(changes, fields);
    if (keys.length !== Object.keys(fields).length || keys.some(key => changes[key] === undefined)) {
      throw new TypeError("Perubahan verifikasi harus lengkap");
    }

    const { expectedStatus, expectedRevision, verificationStatus, verifiedBy, verifiedAt } = changes;
    if (!VERIFICATION_STATUSES.has(expectedStatus)) throw new TypeError("Status awal tidak valid");
    checkApproval({ verificationStatus, verifiedBy, verifiedAt });
    const parameters = [verificationStatus, verifiedBy, verifiedAt, vendorId, expectedStatus];
    if (reviewRevisions) {
      requireId(expectedRevision);
      parameters.push(expectedRevision);
    }
    return Number(changeVerification.run(...parameters).changes);
  }

  function listForAdmin(filters) {
    const { where, parameters } = adminFilter(filters);
    // Count dan halaman dievaluasi dalam satu snapshot statement SQLite.
    const result = db.prepare(
      `WITH filtered AS (
         SELECT v.vendor_id ${VENDOR_WITH_OWNER} ${where}
       ),
       page_rows AS (
         SELECT vendor_id FROM filtered ORDER BY vendor_id DESC LIMIT ? OFFSET ?
       )
       SELECT ${LIST_COLUMNS}, totals.total_items
       FROM (SELECT COUNT(*) AS total_items FROM filtered) AS totals
       LEFT JOIN page_rows ON 1 = 1
       LEFT JOIN vendors AS v ON v.vendor_id = page_rows.vendor_id
       LEFT JOIN users AS u ON u.user_id = v.user_id
       ORDER BY page_rows.vendor_id DESC`
    ).all(...parameters);

    const { total_items: totalItems } = result[0];
    if (!Number.isSafeInteger(totalItems) || totalItems < 0) {
      throw new Error("Jumlah vendor dari database tidak valid");
    }
    const rows = result[0].vendor_id === null ? [] : result.map(listRow);
    return { rows, totalItems };
  }

  return { findByOwnerId, findById, createProfile, updateProfile, updateVerification, listForAdmin };
}
