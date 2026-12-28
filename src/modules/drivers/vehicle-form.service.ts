import { Injectable } from '@nestjs/common';
import type { VehicleBody } from './dto/driver.body.js';
import { fieldError } from './driver-errors.js';
import { DriversRepository, type VehicleValues } from './drivers.repository.js';

/** The driver form's dropdown choices, and what each vehicle type needs. */
@Injectable()
export class VehicleFormService {
  constructor(private readonly drivers: DriversRepository) {}

  /**
   * Colors are the same for every type, so they come once. The form adds
   * "Other" to each dropdown itself.
   */
  async options() {
    const { types, options } = await this.drivers.vehicleChoices();
    const valuesOf = (field: string, typeId: string | null) =>
      options
        .filter((row) => row.field === field && row.vehicleTypeId === typeId)
        .map((row) => row.value);
    return {
      colors: valuesOf('color', null),
      types: types.map((type) => ({
        id: type.id,
        code: type.code,
        name: type.name,
        fields: type.fields,
        plateRequired: type.plateRequired,
        brands: options
          .filter(
            (row) => row.field === 'brand' && row.vehicleTypeId === type.id,
          )
          .map((brand) => ({
            name: brand.value,
            models: options
              .filter((row) => row.parentId === brand.id)
              .map((row) => row.value),
          })),
        seats: valuesOf('seats', type.id).map(Number),
        loadCapacityKg: valuesOf('load_capacity', type.id).map(Number),
        engineSizes: valuesOf('engine_size', type.id),
      })),
    };
  }

  /**
   * Checks the vehicle against its type. Values the type has no field for are
   * dropped: they are left over from switching the type in the form.
   */
  async resolve(body: VehicleBody, path = 'vehicle'): Promise<VehicleValues> {
    const type = await this.drivers.findVehicleType(body.typeId);
    if (!type) throw fieldError(`${path}.typeId`, 'Choose a vehicle type.');
    if (type.plateRequired && !body.plate) {
      throw fieldError(`${path}.plate`, 'Enter the plate number.');
    }
    if (type.code === 'other' && !body.customType) {
      throw fieldError(`${path}.customType`, 'Enter the vehicle type.');
    }
    const shown = new Set(type.fields);
    return {
      vehicleTypeId: type.id,
      customType: type.code === 'other' ? (body.customType ?? null) : null,
      brand: shown.has('brand') ? (body.brand ?? null) : null,
      model: shown.has('model') ? (body.model ?? null) : null,
      color: shown.has('color') ? (body.color ?? null) : null,
      plate: type.plateRequired ? body.plate!.toUpperCase() : null,
      seats: shown.has('seats') ? (body.seats ?? null) : null,
      loadCapacityKg: shown.has('load_capacity')
        ? (body.loadCapacityKg ?? null)
        : null,
      engineSize: shown.has('engine_size') ? (body.engineSize ?? null) : null,
    };
  }
}
