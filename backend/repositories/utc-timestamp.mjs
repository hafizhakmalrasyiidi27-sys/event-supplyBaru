// Validasi timestamp UTC ISO 8601 yang ketat, dipakai bersama oleh repository.
// Format yang diterima: YYYY-MM-DDTHH:MM:SSZ atau YYYY-MM-DDTHH:MM:SS.mmmZ
// (tepat tiga digit milidetik). Tanggal dan jam harus valid menurut kalender,
// bukan hanya cocok dengan pola teks.

const POLA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{3})?Z$/;

function tahunKabisat(tahun) {
  return (tahun % 4 === 0 && tahun % 100 !== 0) || tahun % 400 === 0;
}

function hariDalamBulan(tahun, bulan) {
  if (bulan === 2) return tahunKabisat(tahun) ? 29 : 28;
  return [4, 6, 9, 11].includes(bulan) ? 30 : 31;
}

export function isValidUtcTimestamp(nilai) {
  if (typeof nilai !== "string") return false;
  const cocok = POLA.exec(nilai);
  if (!cocok) return false;

  const [tahun, bulan, hari, jam, menit, detik] = cocok.slice(1, 7).map(Number);
  return (
    tahun >= 1 &&
    bulan >= 1 &&
    bulan <= 12 &&
    hari >= 1 &&
    hari <= hariDalamBulan(tahun, bulan) &&
    jam <= 23 &&
    menit <= 59 &&
    detik <= 59
  );
}
