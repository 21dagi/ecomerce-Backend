import type { Transaction } from '../database.client.js';
import { vehicleOptions, vehicleTypes } from '../schema/index.js';
import {
  VEHICLE_COLORS,
  VEHICLE_TYPES,
  type VehicleField,
} from './vehicle-data.js';

export interface VehiclesSeedResult {
  typesAdded: number;
  optionsAdded: number;
}

type OptionInput = typeof vehicleOptions.$inferInsert;

/**
 * Vehicle types and dropdown choices for the driver form. Rows that already
 * exist are left unchanged, so hiding one with `active = false` survives a
 * re-run.
 */
export async function seedVehicles(
  tx: Transaction,
): Promise<VehiclesSeedResult> {
  const addedTypes = await tx
    .insert(vehicleTypes)
    .values(
      VEHICLE_TYPES.map(({ code, name, fields, plateRequired }, index) => ({
        code,
        name,
        fields: [...fields],
        plateRequired,
        sortOrder: index + 1,
      })),
    )
    .onConflictDoNothing({ target: vehicleTypes.code })
    .returning({ id: vehicleTypes.id });

  const typeRows = await tx
    .select({ id: vehicleTypes.id, code: vehicleTypes.code })
    .from(vehicleTypes);
  const typeIdByCode = new Map(typeRows.map((row) => [row.code, row.id]));
  const typeId = (code: string): string => {
    const found = typeIdByCode.get(code);
    if (!found) throw new Error(`Vehicle type ${code} is missing after insert`);
    return found;
  };

  let optionsAdded = await insertOptions(tx, [
    ...choices(null, 'color', VEHICLE_COLORS),
    ...VEHICLE_TYPES.flatMap((type) => {
      const vehicleTypeId = typeId(type.code);
      return [
        ...choices(vehicleTypeId, 'brand', Object.keys(type.brands ?? {})),
        ...choices(vehicleTypeId, 'seats', type.seats),
        ...choices(vehicleTypeId, 'load_capacity', type.loadCapacity),
        ...choices(vehicleTypeId, 'engine_size', type.engineSize),
      ];
    }),
  ]);

  // Models point at their brand, so they go in once the brands have ids.
  const optionRows = await tx
    .select({
      id: vehicleOptions.id,
      vehicleTypeId: vehicleOptions.vehicleTypeId,
      field: vehicleOptions.field,
      value: vehicleOptions.value,
    })
    .from(vehicleOptions);
  const brandIds = new Map(
    optionRows
      .filter((row) => row.field === 'brand')
      .map((row) => [`${row.vehicleTypeId}:${row.value}`, row.id]),
  );
  optionsAdded += await insertOptions(
    tx,
    VEHICLE_TYPES.flatMap((type) => {
      const vehicleTypeId = typeId(type.code);
      return Object.entries(type.brands ?? {}).flatMap(([brand, models]) => {
        const parentId = brandIds.get(`${vehicleTypeId}:${brand}`);
        if (!parentId)
          throw new Error(`Brand ${brand} is missing after insert`);
        return choices(vehicleTypeId, 'model', models).map((option) => ({
          ...option,
          parentId,
        }));
      });
    }),
  );

  return { typesAdded: addedTypes.length, optionsAdded };
}

function choices(
  vehicleTypeId: string | null,
  field: VehicleField,
  values: readonly (string | number)[] = [],
): OptionInput[] {
  return values.map((value, index) => ({
    vehicleTypeId,
    field,
    value: String(value),
    sortOrder: index + 1,
  }));
}

async function insertOptions(
  tx: Transaction,
  values: OptionInput[],
): Promise<number> {
  const added = await tx
    .insert(vehicleOptions)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: vehicleOptions.id });
  return added.length;
}
