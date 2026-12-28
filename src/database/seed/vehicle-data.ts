import type { vehicleField } from '../schema/index.js';

export type VehicleField = (typeof vehicleField.enumValues)[number];

export interface VehicleTypeSeed {
  code: string;
  name: string;
  fields: readonly VehicleField[];
  plateRequired: boolean;
  /** Models by brand, in the order the dropdown shows them. */
  brands?: Readonly<Record<string, readonly string[]>>;
  /** Seat counts. */
  seats?: readonly number[];
  /** Load capacity in kg. */
  loadCapacity?: readonly number[];
  engineSize?: readonly string[];
}

/** Offered for every vehicle type. */
export const VEHICLE_COLORS = [
  'White',
  'Black',
  'Silver',
  'Gray',
  'Blue',
  'Red',
  'Green',
  'Yellow',
  'Brown',
  'Beige',
  'Orange',
] as const;

/**
 * Vehicles common on Ethiopian roads. The form always adds "Other", so this
 * list only has to cover the usual cases.
 */
export const VEHICLE_TYPES: readonly VehicleTypeSeed[] = [
  {
    code: 'car',
    name: 'Car',
    fields: ['brand', 'model', 'color', 'seats'],
    plateRequired: true,
    brands: {
      Toyota: [
        'Corolla',
        'Vitz',
        'Yaris',
        'Axio',
        'Belta',
        'Platz',
        'RAV4',
        'Land Cruiser',
        'Prado',
        'bZ4X',
      ],
      Suzuki: ['Dzire', 'Swift', 'Alto', 'S-Presso', 'Celerio', 'Ertiga'],
      Hyundai: ['Atos', 'Grand i10', 'Accent', 'Elantra', 'Tucson', 'Creta'],
      Kia: ['Picanto', 'Morning', 'Rio', 'Sportage'],
      BYD: ['Seagull', 'Dolphin', 'Yuan Plus', 'Song Plus', 'E2'],
      Volkswagen: ['Golf', 'Polo', 'ID.3', 'ID.4', 'ID.6'],
      Nissan: ['Sunny', 'Tiida', 'March', 'X-Trail'],
      Lifan: ['320', '520', '530', '620', 'X60'],
      Lada: ['2107', 'Niva'],
    },
    seats: [2, 4, 5, 7, 8],
  },
  {
    code: 'motorcycle',
    name: 'Motorcycle',
    fields: ['brand', 'model', 'color', 'engine_size'],
    plateRequired: true,
    brands: {
      Bajaj: ['Boxer', 'Pulsar', 'Discover', 'Platina'],
      TVS: ['Apache', 'HLX', 'Star'],
      Honda: ['CG 125', 'CB 125', 'XL 125'],
      Yamaha: ['YBR 125', 'Crux', 'DT 125'],
      Suzuki: ['AX100', 'GN 125'],
      Lifan: ['LF 125', 'LF 150', 'LF 200'],
      Hero: ['Splendor', 'Hunk'],
    },
    engineSize: [
      'Electric',
      '100 cc',
      '110 cc',
      '125 cc',
      '150 cc',
      '180 cc',
      '200 cc',
      '250 cc',
    ],
  },
  {
    code: 'van',
    name: 'Van',
    fields: ['brand', 'model', 'color', 'seats', 'load_capacity'],
    plateRequired: true,
    brands: {
      Toyota: ['HiAce', 'LiteAce', 'TownAce'],
      Suzuki: ['Every', 'Eeco', 'Carry', 'APV'],
      Hyundai: ['H-1', 'Staria'],
      Nissan: ['Urvan', 'Vanette'],
      DFSK: ['K05', 'K07', 'EC35'],
      Changan: ['Star'],
    },
    seats: [2, 3, 5, 8, 12, 15],
    loadCapacity: [300, 500, 750, 1000, 1500],
  },
  {
    code: 'truck',
    name: 'Truck',
    fields: ['brand', 'model', 'color', 'load_capacity'],
    plateRequired: true,
    brands: {
      Isuzu: ['NPR', 'NKR', 'FSR', 'FVR', 'D-Max'],
      Toyota: ['Hilux', 'Dyna'],
      Mitsubishi: ['Canter', 'L200'],
      Sinotruk: ['HOWO'],
      Hino: ['300', '500'],
      FAW: ['Tiger V'],
      Ford: ['Ranger'],
      JAC: ['N-Series'],
    },
    loadCapacity: [1000, 1500, 2500, 3500, 5000, 7000, 10000, 20000],
  },
  {
    code: 'three_wheeler',
    name: 'Three-wheeler',
    fields: ['brand', 'color', 'load_capacity'],
    plateRequired: true,
    brands: { Bajaj: [], TVS: [], Piaggio: [] },
    loadCapacity: [200, 300, 500, 750],
  },
  {
    code: 'bicycle',
    name: 'Bicycle',
    fields: ['color'],
    plateRequired: false,
  },
  {
    code: 'other',
    name: 'Other',
    fields: ['color', 'load_capacity'],
    plateRequired: true,
    loadCapacity: [50, 100, 300, 500, 1000, 2500, 5000],
  },
];
