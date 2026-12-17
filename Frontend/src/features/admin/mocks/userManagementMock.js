import {
  vendorVerificationMock,
} from "./vendorVerificationMock.js";

const existingVendorUsers =
  vendorVerificationMock.vendors.map(vendor => ({
    id: vendor.owner.id,
    name: vendor.owner.name,
    email: vendor.owner.email,
    role: "VENDOR",
    accountStatus: vendor.accountStatus,
    createdAt: null,
    lastLoginAt: null,
    updatedAt: null,
    version: 0,
    isMock: true,
  }));

const newVendorUser = {
  id: "USR-VND-049",
  name: "Demo Vendor Baru",
  email: "vendor049@example.com",
  role: "VENDOR",
  accountStatus: "ACTIVE",
  createdAt: null,
  lastLoginAt: null,
  updatedAt: null,
  version: 0,
  isMock: true,
};

const firstNames = [
  "Nadia",
  "Rizky",
  "Aulia",
  "Fahri",
  "Nabila",
  "Dimas",
  "Putri",
  "Rafi",
  "Aisyah",
  "Bagas",
  "Zahra",
  "Farhan",
];

const lastNames = [
  "Pratama",
  "Ramadhan",
  "Saputra",
  "Anindya",
  "Wijaya",
  "Permata",
];

const suspendedStudents = new Set([
  3, 17, 29, 45, 61,
]);

const studentUsers = Array.from(
  { length: 69 },
  (_, index) => {
    const number = index + 1;

    const code = String(number)
      .padStart(3, "0");

    const firstName =
      firstNames[index % firstNames.length];

    const lastName =
      lastNames[
        Math.floor(index / firstNames.length)
      ];

    const createdAt = new Date(
      Date.UTC(2026, 7, 9 + index)
    ).toISOString();

    const lastLoginAt =
      number % 7 === 0
        ? null
        : new Date(
            Date.UTC(
              2026,
              11,
              1 + (index % 15),
              3 + (index % 8)
            )
          ).toISOString();

    return {
      id: `USR-STD-${code}`,
      name: `${firstName} ${lastName}`,
      email: `student${code}@example.com`,
      role: "STUDENT",
      accountStatus:
        suspendedStudents.has(number)
          ? "SUSPENDED"
          : "ACTIVE",
      createdAt,
      lastLoginAt,
      updatedAt: null,
      version: 0,
      isMock: true,
    };
  }
);

const adminUsers = [
  {
    id: "DEMO-ADMIN-001",
    name: "Admin Demo",
    email: "admin@example.com",
    role: "ADMIN",
    accountStatus: "ACTIVE",
    createdAt: null,
    lastLoginAt: null,
    updatedAt: null,
    version: 0,
    isMock: true,
  },
  {
    id: "DEMO-ADMIN-002",
    name: "Admin Supervisor",
    email: "supervisor@example.com",
    role: "ADMIN",
    accountStatus: "ACTIVE",
    createdAt: null,
    lastLoginAt: null,
    updatedAt: null,
    version: 0,
    isMock: true,
  },
];

const users = [
  ...adminUsers,
  ...existingVendorUsers,
  newVendorUser,
  ...studentUsers,
].map(user => Object.freeze(user));

export const userManagementMock = Object.freeze({
  users: Object.freeze(users),
  dataMode: "MOCK",
  isMock: true,
});
