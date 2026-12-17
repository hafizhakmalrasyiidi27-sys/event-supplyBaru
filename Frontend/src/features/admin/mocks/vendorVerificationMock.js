/**
 * Event Supply - Admin Vendor Verification Mock Dataset
 * Feature: A02
 * Data mode: MOCK / DEMO
 *
 * All records are fictional.
 * This module does not represent backend API responses.
 */

export const VENDOR_VERIFICATION_STATUS = Object.freeze({
  PENDING: "PENDING",
  VERIFIED: "VERIFIED",
  REJECTED: "REJECTED",
  SUSPENDED: "SUSPENDED",
});

export const VENDOR_ACCOUNT_STATUS = Object.freeze({
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
});

const storeNames = [
  "Nusantara Event Supply",
  "Surabaya Stage Production",
  "Kreasi Visual Studio",
  "Sewa Perlengkapan Event",
  "Artspace Production",
  "Campus Event Partner",
  "Meridian Event Equipment",
  "Prima Sound System",
  "Spectrum Lighting",
  "Harmoni Event Decoration",
  "Astra Creative Studio",
  "Elevate Stage Solutions",
  "Orion Event Production",
  "Lentera Decoration",
  "Arunika Creative",
  "Momentum Event Rental",
  "Sarana Event Mandiri",
  "Cakrawala Production",
  "Pioneer Event Services",
  "Urban Stage Indonesia",
  "Delta Sound Production",
  "Vertex Event Equipment",
  "Kanvas Creative Studio",
  "Brilliant Lighting",
  "Satria Event Rental",
  "Polaris Stage Production",
  "Citra Event Decoration",
  "Luminous Event Services",
  "Pacific Equipment Rental",
  "Aurora Creative Space",
  "Sentra Event Logistics",
  "Atlas Sound System",
  "Panggung Kreatif",
  "Elevasi Event Solutions",
  "Ruang Kreasi Event",
  "Prime Event Supply",
  "Infinity Stage Studio",
  "Solusi Dekorasi Kampus",
  "Bintang Event Services",
  "Nexa Event Production",
  "Sinar Multimedia",
  "Unity Event Equipment",
  "Vibrant Creative Studio",
  "Mitra Panggung",
  "Bluewave Event Rental",
  "Mahakarya Decoration",
  "Fusion Event Solutions",
  "Horizon Event Services",
];

const ownerNames = [
  "Arqam Mahendra",
  "Dafa Pratama",
  "Caca Anindya",
  "Sophy Alesha",
  "Stipen Wijaya",
  "Aditya Ramadhan",
  "Nadia Permata",
  "Rizky Saputra",
  "Dinda Maharani",
  "Fajar Nugraha",
  "Putri Amelia",
  "Bagas Firmansyah",
  "Rania Safitri",
  "Ilham Kurniawan",
  "Alya Oktaviani",
  "Farhan Maulana",
  "Nabila Zahra",
  "Rafi Hidayat",
  "Keisha Larasati",
  "Dimas Aryanto",
  "Anisa Rahmawati",
  "Reza Alfiansyah",
  "Vania Kusuma",
  "Gilang Prakoso",
  "Intan Puspita",
  "Akmal Fauzan",
  "Salsa Aulia",
  "Rangga Setiawan",
  "Tiara Handayani",
  "Kevin Gunawan",
  "Shania Lestari",
  "Bima Prasetyo",
  "Aurel Nathania",
  "Hafiz Fadillah",
  "Melisa Anggraini",
  "Yoga Hermawan",
  "Amanda Cahyani",
  "Dion Febrianto",
  "Syifa Khairunnisa",
  "Rendy Darmawan",
  "Clarissa Ayuningtyas",
  "Ardi Wicaksono",
  "Bella Nurfadila",
  "Fikri Alamsyah",
  "Cindy Kartika",
  "Zidan Syahputra",
  "Meylani Salsabila",
  "Andre Kharisma",
];

const locations = [
  "Sukolilo, Surabaya",
  "Rungkut, Surabaya",
  "Gubeng, Surabaya",
  "Wonokromo, Surabaya",
  "Mulyorejo, Surabaya",
  "Tegalsari, Surabaya",
];

const statusOverrides = Object.freeze({
  0: "PENDING",
  1: "VERIFIED",
  2: "PENDING",
  3: "REJECTED",
  4: "SUSPENDED",
  5: "VERIFIED",
});

function resolveVerificationStatus(index) {
  if (Object.hasOwn(statusOverrides, index)) {
    return statusOverrides[index];
  }

  if (index >= 6 && index <= 11) {
    return VENDOR_VERIFICATION_STATUS.PENDING;
  }

  if (index >= 12 && index <= 13) {
    return VENDOR_VERIFICATION_STATUS.REJECTED;
  }

  if (index === 14) {
    return VENDOR_VERIFICATION_STATUS.SUSPENDED;
  }

  return VENDOR_VERIFICATION_STATUS.VERIFIED;
}

const vendors = storeNames.map((storeName, index) => {
  const number = String(index + 1).padStart(3, "0");

  const verificationStatus =
    resolveVerificationStatus(index);

  const ownerName = ownerNames[index];

  const submittedDate = new Date(
    Date.UTC(2026, 11, 15 - index, 7, 30)
  ).toISOString();

  return Object.freeze({
    id: `VND-${number}`,
    storeName,

    owner: Object.freeze({
      id: `USR-VND-${number}`,
      name: ownerName,
      email: `vendor${number}@example.com`,
    }),

    address:
      locations[index % locations.length] +
      ", Jawa Timur (DEMO)",

    description:
      "Simulated event procurement business providing " +
      "equipment and services for campus activities.",

    accountStatus:
      index === 5 || index === 23
        ? VENDOR_ACCOUNT_STATUS.SUSPENDED
        : VENDOR_ACCOUNT_STATUS.ACTIVE,

    verificationStatus,

    evidence: Object.freeze({
      reference: `DEMO-EVIDENCE-${number}`,
      type: "MOCK_REFERENCE",
      submittedAt: submittedDate,
      available: true,
    }),

    submittedAt: submittedDate,

    reviewNote:
      verificationStatus === "REJECTED"
        ? "DEMO: Verification evidence requires correction."
        : verificationStatus === "SUSPENDED"
          ? "DEMO: Store verification requires further review."
          : null,

    isMock: true,
  });
});

export const vendorVerificationMock = Object.freeze({
  isMock: true,
  dataMode: "MOCK",
  snapshotAt: "2026-12-15T10:00:00.000Z",
  vendors: Object.freeze(vendors),
});
