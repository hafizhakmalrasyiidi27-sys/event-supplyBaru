import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const MAXMEM_BAWAAN = 256 * 1024 * 1024;

// Profil yang diizinkan. Parameter di dalam hash tersimpan TIDAK dipercaya,
// hanya dicocokkan dengan daftar ini.
const PROFIL_LAMA = Object.freeze({ N: 16384, r: 8, p: 1 });
const PROFIL_V2 = Object.freeze({ N: 131072, r: 8, p: 1 });
const PROFIL_V2_TEKS = "N=131072,r=8,p=1";

const SALT_HEX = /^[0-9a-f]{32}$/;
const HASH_HEX = /^[0-9a-f]{128}$/;

function turunkan(plain, salt, profil, maxmem) {
  return scryptAsync(plain, salt, KEY_LENGTH, { ...profil, maxmem });
}

// Mengembalikan { salt, profil, hash } atau null kalau format tidak dikenal.
function bacaHash(stored) {
  if (typeof stored !== "string") return null;
  const parts = stored.split("$");
  if (parts[0] !== "scrypt") return null;

  // Format lama: scrypt$<salt hex>$<hash hex>
  // Salt lama dipakai sebagai TEKS hex (bukan hasil decode), sesuai cara pembuatannya.
  if (parts.length === 3) {
    const [, salt, hash] = parts;
    if (!SALT_HEX.test(salt) || !HASH_HEX.test(hash)) return null;
    return { salt, profil: PROFIL_LAMA, hash: Buffer.from(hash, "hex") };
  }

  // Format v2: scrypt$v2$N=131072,r=8,p=1$<salt hex>$<hash hex>
  if (parts.length === 5 && parts[1] === "v2" && parts[2] === PROFIL_V2_TEKS) {
    const [, , , salt, hash] = parts;
    if (!SALT_HEX.test(salt) || !HASH_HEX.test(hash)) return null;
    return {
      salt: Buffer.from(salt, "hex"),
      profil: PROFIL_V2,
      hash: Buffer.from(hash, "hex"),
    };
  }

  return null;
}

export async function hashPassword(plain, opsi = {}) {
  if (typeof plain !== "string") {
    throw new TypeError("Password harus berupa teks");
  }
  const maxmem = opsi.maxmem ?? MAXMEM_BAWAAN;
  const salt = randomBytes(SALT_BYTES);
  const hash = await turunkan(plain, salt, PROFIL_V2, maxmem);
  return `scrypt$v2$${PROFIL_V2_TEKS}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(plain, stored, opsi = {}) {
  if (typeof plain !== "string") return false;

  const dibaca = bacaHash(stored);
  if (!dibaca) return false;

  const maxmem = opsi.maxmem ?? MAXMEM_BAWAAN;
  // Kalau scrypt gagal (misalnya memori), error DILEMPAR, bukan dianggap password salah.
  const turunan = await turunkan(plain, dibaca.salt, dibaca.profil, maxmem);
  return timingSafeEqual(turunan, dibaca.hash);
}

// Hash v2 yang valid dari password acak, untuk verifikasi saat email tidak ditemukan.
// Dibuat saat aplikasi mulai dan diinjeksi, bukan ditulis di kode.
export async function createDummyPasswordHash() {
  return hashPassword(randomBytes(24).toString("hex"));
}
