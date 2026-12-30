/** Made-up people and texts for `demo.ts`. Nobody here is a real customer. */

export const DEMO_CUSTOMERS = [
  'Selamawit Tesfaye',
  'Dawit Alemu',
  'Hanna Girma',
  'Yonas Bekele',
  'Meron Haile',
  'Samuel Tadesse',
  'Bethlehem Assefa',
  'Abel Mekonnen',
  'Ruth Worku',
  'Kaleb Desta',
  'Tigist Lemma',
  'Nahom Getachew',
] as const;

export const DEMO_COMPANIES = [
  {
    name: 'Selam Express Delivery',
    address: 'Megenagna, Addis Ababa',
    contactPerson: 'Bereket Solomon',
    declaredDriverCount: 12,
    status: 'approved',
  },
  {
    name: 'Blue Nile Couriers',
    address: 'Mexico Square, Addis Ababa',
    contactPerson: 'Saron Abebe',
    declaredDriverCount: 8,
    status: 'approved',
  },
  {
    name: 'Addis Swift Logistics',
    address: 'Kality, Addis Ababa',
    contactPerson: 'Eyob Mulugeta',
    declaredDriverCount: 20,
    status: 'pending',
  },
] as const;

export interface DemoDriver {
  name: string;
  /** Position in `DEMO_COMPANIES`. Left out: works alone. */
  company?: number;
  status: 'approved' | 'pending';
  /** 1 is Monday. */
  days: number[];
  vehicle: {
    type: string;
    brand?: string;
    model?: string;
    color: string;
    plate: string | null;
    seats?: number;
    loadCapacityKg?: number;
    engineSize?: string;
  };
}

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

export const DEMO_DRIVERS: readonly DemoDriver[] = [
  {
    name: 'Biruk Tilahun',
    status: 'approved',
    days: EVERY_DAY,
    vehicle: {
      type: 'motorcycle',
      brand: 'Bajaj',
      model: 'Boxer',
      color: 'Red',
      plate: 'DEMO-1001',
      engineSize: '150 cc',
    },
  },
  {
    name: 'Fitsum Kebede',
    status: 'approved',
    days: EVERY_DAY,
    vehicle: {
      type: 'car',
      brand: 'Toyota',
      model: 'Vitz',
      color: 'White',
      plate: 'DEMO-1002',
      seats: 5,
    },
  },
  {
    name: 'Mikias Teshome',
    status: 'approved',
    days: [1, 2, 3, 4, 5],
    vehicle: {
      type: 'motorcycle',
      brand: 'TVS',
      model: 'Apache',
      color: 'Black',
      plate: 'DEMO-1003',
      engineSize: '180 cc',
    },
  },
  {
    name: 'Henok Wondimu',
    company: 0,
    status: 'approved',
    days: EVERY_DAY,
    vehicle: {
      type: 'van',
      brand: 'Toyota',
      model: 'HiAce',
      color: 'White',
      plate: 'DEMO-1004',
      seats: 3,
      loadCapacityKg: 1000,
    },
  },
  {
    name: 'Robel Amare',
    company: 0,
    status: 'approved',
    days: [1, 2, 3, 4, 5, 6],
    vehicle: {
      type: 'motorcycle',
      brand: 'Honda',
      model: 'CG 125',
      color: 'Blue',
      plate: 'DEMO-1005',
      engineSize: '125 cc',
    },
  },
  {
    name: 'Natnael Fikru',
    company: 1,
    status: 'approved',
    days: EVERY_DAY,
    vehicle: {
      type: 'truck',
      brand: 'Isuzu',
      model: 'NPR',
      color: 'White',
      plate: 'DEMO-1006',
      loadCapacityKg: 3500,
    },
  },
  {
    name: 'Yared Nigussie',
    company: 1,
    status: 'approved',
    days: [2, 4, 6, 7],
    vehicle: { type: 'bicycle', color: 'Green', plate: null },
  },
  {
    name: 'Surafel Hailu',
    status: 'pending',
    days: [1, 2, 3, 4, 5, 6],
    vehicle: {
      type: 'car',
      brand: 'Suzuki',
      model: 'Dzire',
      color: 'Silver',
      plate: 'DEMO-1008',
      seats: 5,
    },
  },
  {
    name: 'Mahlet Zerihun',
    status: 'pending',
    days: [5, 6, 7],
    vehicle: {
      type: 'motorcycle',
      brand: 'Yamaha',
      model: 'YBR 125',
      color: 'Yellow',
      plate: 'DEMO-1009',
      engineSize: '125 cc',
    },
  },
];

/** The first of these that are loaded and in reach are used. */
export const DEMO_PLACES = [
  'Megenagna',
  'Sidist Kilo',
  'Arat Kilo',
  'Piassa',
  'CMC',
  'Sarbet',
  'Kazanchis',
  'Gerji',
  'Ayat',
  'Mexico',
  'Lideta',
  'Bole',
  'Summit',
  'Merkato',
  'Lebu',
] as const;

export const DEMO_ADDRESSES = [
  'Near the main roundabout, 2nd floor',
  'Blue gate behind the bank',
  'Office 405, 4th floor',
  'Ground floor, next to the pharmacy',
  'Building B, apartment 12',
  'Opposite the school entrance',
] as const;

/** `[who, minutes after the first message, text]` */
type DemoLine = readonly ['customer' | 'staff', number, string];

export const DEMO_CHATS: readonly {
  customer: number;
  hoursAgo: number;
  lines: readonly DemoLine[];
}[] = [
  {
    customer: 0,
    hoursAgo: 1.5,
    lines: [
      ['customer', 0, 'Hello, do you have the HP ProBook in stock today?'],
      ['staff', 4, 'Hello Selamawit! Yes, we do. It can be with you today.'],
      ['customer', 9, 'Great. Is the warranty one year?'],
      ['staff', 12, 'Yes, 12 months, and we repair it here in Addis.'],
      [
        'customer',
        31,
        'Perfect, I will order now. Can I pay by bank transfer?',
      ],
    ],
  },
  {
    customer: 3,
    hoursAgo: 0.6,
    lines: [
      ['customer', 0, 'Hi, my order says packed. When will the driver come?'],
      ['customer', 6, 'I am at the office until 6 pm.'],
    ],
  },
  {
    customer: 5,
    hoursAgo: 27,
    lines: [
      ['customer', 0, 'Can you deliver a server to CMC?'],
      ['staff', 11, 'Yes. Search for CMC at checkout to see the exact price.'],
      ['customer', 14, 'Found it, thank you!'],
      ['staff', 16, 'You are welcome. We call you before the driver leaves.'],
    ],
  },
  {
    customer: 8,
    hoursAgo: 52,
    lines: [
      ['customer', 0, 'ሰላም፣ ላፕቶፑ በአማርኛ ኪቦርድ አለው?'],
      ['staff', 18, 'ሰላም! በአማርኛ መጻፍ ይቻላል፣ እኛ እናስተካክልልዎታለን።'],
      ['customer', 25, 'በጣም አመሰግናለሁ'],
    ],
  },
  {
    customer: 10,
    hoursAgo: 4,
    lines: [
      [
        'customer',
        0,
        'We need 15 monitors for our school. Is there a discount?',
      ],
      ['staff', 7, 'Yes, for that many we make you a quote. For which date?'],
      ['customer', 22, 'By the end of next week if possible.'],
    ],
  },
];

export const DEMO_FEEDBACK = [
  {
    customer: 1,
    daysAgo: 0.2,
    rating: 5,
    topic: 'delivery',
    status: 'new',
    message: 'The driver called first and arrived in one hour. Very good!',
  },
  {
    customer: 4,
    daysAgo: 1.3,
    rating: 4,
    topic: 'website',
    status: 'new',
    message: 'Easy to use. Please add more pictures of the laptops.',
  },
  {
    customer: 6,
    daysAgo: 3,
    rating: 2,
    topic: 'payment',
    status: 'in_progress',
    message: 'My bank transfer took a whole day to be checked.',
    staffNote: 'Asked finance to check receipts twice a day.',
  },
  {
    customer: 9,
    daysAgo: 8,
    rating: 5,
    topic: 'support',
    status: 'resolved',
    message: 'The chat helped me choose the right router.',
  },
  {
    customer: 11,
    daysAgo: 12,
    rating: 3,
    topic: 'products',
    status: 'resolved',
    message: 'I could not find a UPS. Do you plan to sell them?',
    staffNote: 'Passed on to purchasing.',
  },
] as const;

/** Written by the buyers of finished orders. */
export const DEMO_REVIEWS = [
  [5, 'Exactly as described, and it arrived the same day.'],
  [4, 'Good quality for the price. The box had a small dent.'],
  [5, 'Works perfectly in our office. We will order again.'],
  [5, 'Original product with a real warranty. Thank you!'],
  [3, 'It works, but the delivery was a little late.'],
  [4, 'Easy to set up. I use it every day.'],
  [5, 'Best price I found in Addis.'],
  [4, 'Solid and fast. I recommend it.'],
  [2, 'It is fine, but I expected a longer cable.'],
  [5, 'Very happy with it, and support answered quickly.'],
] as const;

export const DEMO_QUOTES = [
  {
    customer: 10,
    daysAgo: 0.1,
    company: 'Bright Future School',
    need: '15 monitors for the computer room, by the end of next week.',
    status: 'new',
  },
  {
    customer: 7,
    daysAgo: 2,
    company: 'Entoto Trading PLC',
    need: '10 business laptops with bags, and help setting them up.',
    status: 'quoted',
    total: '948000.00',
  },
  {
    customer: 5,
    daysAgo: 9,
    company: 'Lucy Hotel',
    need: 'Wi-Fi for three floors: access points and a switch.',
    status: 'accepted',
    total: '421800.00',
  },
] as const;

export const DEMO_CAMPAIGNS = [
  {
    name: 'Telegram channel',
    source: 'telegram',
    medium: 'social',
    code: 'demo-telegram',
    visits: 64,
  },
  {
    name: 'Back to school',
    source: 'facebook',
    medium: 'paid',
    code: 'demo-back-to-school',
    visits: 41,
  },
] as const;
