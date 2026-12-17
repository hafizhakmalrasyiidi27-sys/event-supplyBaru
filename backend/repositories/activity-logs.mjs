const ACTIONS = new Set([
  "REGISTER",
  "LOGIN",
  "LOGOUT",
  "VENDOR_PROFILE_CREATED",
  "VENDOR_PROFILE_UPDATED",
  "VENDOR_PROFILE_RESUBMITTED",
  "VENDOR_VERIFICATION_REVIEW_REQUIRED",
  "VENDOR_VERIFICATION_APPROVED",
  "VENDOR_VERIFICATION_REJECTED",
  "VENDOR_VERIFICATION_SUSPENDED",
  "VENDOR_VERIFICATION_REINSTATED",
  "USER_ACCOUNT_SUSPENDED",
  "USER_ACCOUNT_REACTIVATED",
  "ORDER_STATUS_UPDATED",
  "QUOTATION_OFFERED",
  "QUOTATION_ACCEPTED",
  "QUOTATION_REJECTED",
  "ORDER_REVIEW_CREATED",
]);
const RESULTS = new Set(["SUCCESS", "FAILED"]);

function idValid(nilai) {
  return Number.isSafeInteger(nilai) && nilai > 0;
}

function idOpsional(nilai) {
  return nilai === null || idValid(nilai);
}

export function createActivityLogsRepository(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new TypeError("Repository membutuhkan instance database");
  }

  const sisip = db.prepare(
    `INSERT INTO activity_logs (actor_id, target_user_id, action, result)
     VALUES (?, ?, ?, ?)`
  );

  function createActivityLog(data) {
    if (data === null || typeof data !== "object") {
      throw new TypeError("Data log harus berupa objek");
    }
    const { actorId = null, targetUserId = null, action, result } = data;
    if (!idOpsional(actorId)) throw new TypeError("actorId tidak valid");
    if (!idOpsional(targetUserId)) throw new TypeError("targetUserId tidak valid");
    if (!ACTIONS.has(action)) throw new TypeError("action tidak valid");
    if (!RESULTS.has(result)) throw new TypeError("result tidak valid");

    const hasil = sisip.run(actorId, targetUserId, action, result);
    if (hasil.changes !== 1) throw new Error("Log aktivitas tidak tersimpan");
    const id = Number(hasil.lastInsertRowid);
    if (!idValid(id)) {
      throw new Error("ID log baru dari database tidak valid");
    }
    return id;
  }

  return { createActivityLog };
}
