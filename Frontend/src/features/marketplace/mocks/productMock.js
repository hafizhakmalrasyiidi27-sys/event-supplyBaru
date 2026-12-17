
export const productMock = [
  {
    id: 1,
    name: "Tote Bag Canvas Custom",
    category: {
      id: 1,
      name: "Merchandise",
    },
    vendor: {
      id: 1,
      name: "Creative Merch",
      verificationStatus: "VERIFIED",
    },
    transactionType: "PURCHASE",
    mechanism: "TIERED",
    unit: "pcs",
    minOrder: 50,
    startingPrice: 25000,
    stock: 500,
    rentalPriceUnit: null,
  },
  {
    id: 2,
    name: "Wireless Microphone",
    category: {
      id: 2,
      name: "Event Equipment",
    },
    vendor: {
      id: 2,
      name: "SoundPro",
      verificationStatus: "VERIFIED",
    },
    transactionType: "RENTAL",
    mechanism: "RFQ",
    unit: "unit",
    minOrder: 1,
    startingPrice: null,
    stock: 10,
    rentalPriceUnit: "DAY",
  },
  {
    id: 3,
    name: "Event Lanyard Custom",
    category: {
      id: 1,
      name: "Merchandise",
    },
    vendor: {
      id: 3,
      name: "PrintLab",
      verificationStatus: "VERIFIED",
    },
    transactionType: "PURCHASE",
    mechanism: "TIERED",
    unit: "pcs",
    minOrder: 100,
    startingPrice: 5000,
    stock: 1000,
    rentalPriceUnit: null,
  },
  {
    id: 4,
    name: "Event Photography",
    category: {
      id: 3,
      name: "Event Services",
    },
    vendor: {
      id: 4,
      name: "Visual Studio",
      verificationStatus: "VERIFIED",
    },
    transactionType: "SERVICE",
    mechanism: "RFQ",
    unit: "event",
    minOrder: 1,
    startingPrice: null,
    stock: null,
    rentalPriceUnit: null,
  },
];

export const categoryMock = [
  {
    id: 1,
    name: "Merchandise",
    description: null,
  },
  {
    id: 2,
    name: "Event Equipment",
    description: null,
  },
  {
    id: 3,
    name: "Event Services",
    description: null,
  },
];

// Mock response mengikuti struktur GET /products
export const productListMock = {
  items: productMock,
  pagination: {
    page: 1,
    limit: 20,
    totalItems: productMock.length,
    totalPages: 1,
  },
};
