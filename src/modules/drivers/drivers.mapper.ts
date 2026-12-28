import type { DriverDetails } from './drivers.repository.js';

/** What staff must still fill in before the driver can be assigned. */
export function missingDetails(input: {
  availableDays: readonly number[];
  hasVehicle: boolean;
}): ('vehicle' | 'availableDays')[] {
  return [
    ...(input.hasVehicle ? [] : (['vehicle'] as const)),
    ...(input.availableDays.length > 0 ? [] : (['availableDays'] as const)),
  ];
}

export function mapDriver(row: DriverDetails) {
  const { driver, vehicle, vehicleType, company, applicant } = row;
  return {
    id: driver.id,
    name: driver.name,
    phone: driver.phone,
    company: company
      ? { id: company.id, name: company.name, status: company.status }
      : null,
    availableDays: driver.availableDays,
    awayUntil: driver.awayUntil,
    vehicle:
      vehicle && vehicleType
        ? {
            typeId: vehicle.vehicleTypeId,
            typeCode: vehicleType.code,
            typeName: vehicle.customType ?? vehicleType.name,
            customType: vehicle.customType,
            brand: vehicle.brand,
            model: vehicle.model,
            color: vehicle.color,
            plate: vehicle.plate,
            seats: vehicle.seats,
            loadCapacityKg: vehicle.loadCapacityKg,
            engineSize: vehicle.engineSize,
          }
        : null,
    /** Free text from before drivers were registered, to help fill in the vehicle. */
    oldVehicle: vehicle ? null : driver.vehicle,
    hasLicence: driver.licenceMediaId !== null,
    status: driver.status,
    active: driver.active,
    /** False also blocks the driver, whatever their own `active` says. */
    companyActive: company?.active ?? true,
    missing: missingDetails({
      availableDays: driver.availableDays,
      hasVehicle: vehicle !== null,
    }),
    source: driver.applicantCustomerId ? 'application' : 'staff',
    /** The customer account that applied. */
    applicant,
    rejectionReason: driver.rejectionReason,
    note: driver.note,
    liveOrders: row.liveOrders,
    reviewedAt: driver.reviewedAt,
    createdAt: driver.createdAt,
  };
}
