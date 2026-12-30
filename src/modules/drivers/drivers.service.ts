import { Injectable } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import type { Transaction } from '../../database/database.client.js';
import { MediaService, type Uploader } from '../media/media.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { ApplicationsRepository } from './applications.repository.js';
import { CompaniesRepository } from './companies.repository.js';
import type {
  CreateDriverBody,
  DriverForm,
  PatchDriverBody,
  StartLicenceBody,
} from './dto/driver.body.js';
import type { ListDriversQuery } from './dto/list.query.js';
import {
  applicationError,
  duplicateOr,
  fieldError,
  notFound,
} from './driver-errors.js';
import { mapDriver, missingDetails } from './drivers.mapper.js';
import {
  type DriverRow,
  DriversRepository,
  type VehicleValues,
} from './drivers.repository.js';
import { VehicleFormService } from './vehicle-form.service.js';

/** A driver form that passed every check that needs no lock. */
export interface PreparedDriver {
  form: DriverForm;
  vehicle: VehicleValues;
}

@Injectable()
export class DriversService {
  constructor(
    private readonly drivers: DriversRepository,
    private readonly companies: CompaniesRepository,
    private readonly vehicles: VehicleFormService,
    private readonly media: MediaService,
    private readonly applications: ApplicationsRepository,
  ) {}

  async list(query: ListDriversQuery) {
    const { items, total } = await this.drivers.list(query);
    return {
      items: items.map(mapDriver),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string) {
    const row = await this.drivers.findDetails(id);
    if (!row) throw notFound('driver');
    const [history, live] = await Promise.all([
      this.drivers.history(id),
      this.drivers.live(id),
    ]);
    return { driver: mapDriver(row), ...history, live };
  }

  startLicence(body: StartLicenceBody, meta: StaffWriteMeta) {
    return this.media.startPrivateUpload('driver_licence', body, {
      kind: 'staff',
      id: meta.staffUserId,
    });
  }

  async licence(id: string) {
    const driver = await this.drivers.find(id);
    if (!driver?.licenceMediaId) throw notFound('driver');
    return this.media.signedPrivateUpload(
      'driver_licence',
      driver.licenceMediaId,
    );
  }

  async create(body: CreateDriverBody, meta: StaffWriteMeta) {
    const prepared = await this.prepare(body, {
      kind: 'staff',
      id: meta.staffUserId,
    });
    const id = await this.drivers.transaction(async (tx) => {
      if (body.companyId) await this.requireCompany(tx, body.companyId);
      const row = await this.insertApproved(tx, prepared, meta, {
        companyId: body.companyId ?? null,
        awayUntil: body.awayUntil ?? null,
        note: body.note ?? null,
      });
      return row.id;
    });
    return this.get(id);
  }

  async patch(id: string, body: PatchDriverBody, meta: StaffWriteMeta) {
    const existing = await this.drivers.find(id);
    if (!existing) throw notFound('driver');
    const vehicle = body.vehicle && (await this.vehicles.resolve(body.vehicle));
    if (body.licenceId && body.licenceId !== existing.licenceMediaId) {
      await this.media.requirePrivateUpload('driver_licence', body.licenceId, {
        kind: 'staff',
        id: meta.staffUserId,
      });
    }

    const oldLicenceId = await this.drivers.transaction(async (tx) => {
      // Company before driver, the same order as company reviews.
      if (body.companyId) await this.requireCompany(tx, body.companyId);
      const before = await this.drivers.lock(tx, id);
      if (!before) throw notFound('driver');
      const vehicleBefore = await this.drivers.findVehicle(tx, id);
      try {
        const after = await this.drivers.update(tx, id, {
          name: body.name,
          phone: body.phone,
          companyId: body.companyId,
          availableDays: body.availableDays,
          awayUntil: body.awayUntil,
          licenceMediaId: body.licenceId,
          note: body.note,
          active: body.active,
        });
        if (vehicle) {
          await this.drivers.saveVehicle(
            tx,
            id,
            vehicle,
            before.status !== 'rejected',
          );
        }
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'driver.update',
          entity: 'driver',
          entityId: id,
          before: auditView(before, vehicleBefore),
          after: auditView(after, vehicle ?? vehicleBefore),
          ip: meta.ip,
        });
        return before.licenceMediaId === after.licenceMediaId
          ? null
          : before.licenceMediaId;
      } catch (error) {
        throw duplicateOr(error);
      }
    });
    // A replaced licence is personal data nobody needs any more.
    if (oldLicenceId) await this.media.deleteLicence(oldLicenceId);
    return this.get(id);
  }

  async approve(id: string, meta: StaffWriteMeta) {
    const existing = await this.drivers.find(id);
    if (!existing) throw notFound('driver');
    await this.drivers.transaction(async (tx) => {
      if (existing.companyId) {
        const company = await this.companies.lock(tx, existing.companyId);
        if (company?.status !== 'approved') {
          throw applicationError('Approve the company first.');
        }
      }
      const driver = await this.drivers.lock(tx, id);
      if (!driver) throw notFound('driver');
      if (driver.status === 'approved') {
        throw applicationError('This driver is already approved.');
      }
      await this.approveLocked(tx, driver, meta);
      await this.tellApplicant(tx, driver, null);
    });
    return this.get(id);
  }

  async reject(id: string, reason: string, meta: StaffWriteMeta) {
    await this.drivers.transaction(async (tx) => {
      const driver = await this.drivers.lock(tx, id);
      if (!driver) throw notFound('driver');
      if (driver.status !== 'pending') {
        throw applicationError(
          driver.status === 'approved'
            ? 'This driver is approved. Deactivate them instead.'
            : 'This application was already rejected.',
        );
      }
      await this.rejectLocked(tx, driver, reason, meta);
      const company =
        driver.companyId && (await this.companies.find(tx, driver.companyId));
      // Otherwise the review of the whole company still has to come.
      if (!company || company.status === 'approved') {
        await this.tellApplicant(tx, driver, reason);
      }
    });
    return this.get(id);
  }

  /** Everything that can fail without touching the database, before the transaction. */
  async prepare(
    form: DriverForm,
    uploader: Uploader,
    path = '',
  ): Promise<PreparedDriver> {
    const vehicle = await this.vehicles.resolve(form.vehicle, `${path}vehicle`);
    if (form.licenceId) {
      await this.media.requirePrivateUpload(
        'driver_licence',
        form.licenceId,
        uploader,
      );
    }
    return { form, vehicle };
  }

  /** Drivers that staff add need no review. */
  async insertApproved(
    tx: Transaction,
    { form, vehicle }: PreparedDriver,
    meta: StaffWriteMeta,
    extra: Partial<Pick<DriverRow, 'companyId' | 'awayUntil' | 'note'>>,
    path = '',
  ) {
    try {
      const row = await this.drivers.insert(
        tx,
        {
          ...extra,
          name: form.name,
          phone: form.phone,
          availableDays: form.availableDays,
          licenceMediaId: form.licenceId ?? null,
          status: 'approved',
          createdBy: meta.staffUserId,
          reviewedBy: meta.staffUserId,
          reviewedAt: new Date(),
        },
        vehicle,
      );
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'driver.create',
        entity: 'driver',
        entityId: row.id,
        after: auditView(row, vehicle),
        ip: meta.ip,
      });
      return row;
    } catch (error) {
      throw duplicateOr(error, path);
    }
  }

  /**
   * Call with the driver locked. A rejected driver may be approved after all,
   * unless someone else registered the phone or plate in the meantime.
   */
  async approveLocked(
    tx: Transaction,
    driver: DriverRow,
    meta: StaffWriteMeta,
  ) {
    const vehicle = await this.drivers.findVehicle(tx, driver.id);
    const missing = missingDetails({
      availableDays: driver.availableDays,
      hasVehicle: vehicle !== null,
    });
    if (missing.length > 0) {
      throw applicationError(
        `Fill in the vehicle and available days of ${driver.name} first.`,
      );
    }
    try {
      await this.drivers.update(tx, driver.id, {
        status: 'approved',
        rejectionReason: null,
        reviewedBy: meta.staffUserId,
        reviewedAt: new Date(),
      });
      await this.drivers.reservePlate(tx, driver.id, true);
    } catch (error) {
      throw duplicateOr(error);
    }
    await writeAudit(tx, {
      staffUserId: meta.staffUserId,
      action: 'driver.approve',
      entity: 'driver',
      entityId: driver.id,
      before: { status: driver.status },
      after: { status: 'approved' },
      ip: meta.ip,
    });
  }

  /** Call with the driver locked. Frees the phone and plate for a new form. */
  async rejectLocked(
    tx: Transaction,
    driver: DriverRow,
    reason: string,
    meta: StaffWriteMeta,
  ) {
    await this.drivers.update(tx, driver.id, {
      status: 'rejected',
      rejectionReason: reason,
      reviewedBy: meta.staffUserId,
      reviewedAt: new Date(),
    });
    await this.drivers.reservePlate(tx, driver.id, false);
    await writeAudit(tx, {
      staffUserId: meta.staffUserId,
      action: 'driver.reject',
      entity: 'driver',
      entityId: driver.id,
      before: { status: driver.status },
      after: { status: 'rejected', reason },
      ip: meta.ip,
    });
  }

  /** `reason` is null when the driver is approved. */
  private async tellApplicant(
    tx: Transaction,
    driver: DriverRow,
    reason: string | null,
  ) {
    if (!driver.applicantCustomerId) return;
    await this.applications.addEvent(tx, 'application.reviewed', {
      customerId: driver.applicantCustomerId,
      name: driver.name,
      phone: driver.phone,
      approved: reason === null,
      reason,
    });
  }

  private async requireCompany(tx: Transaction, companyId: string) {
    const company = await this.companies.lock(tx, companyId);
    if (company?.status !== 'approved') {
      throw fieldError('companyId', 'Choose an approved company.');
    }
  }
}

function auditView(driver: DriverRow, vehicle: VehicleValues | null) {
  return {
    name: driver.name,
    phone: driver.phone,
    companyId: driver.companyId,
    availableDays: driver.availableDays,
    awayUntil: driver.awayUntil,
    licence: driver.licenceMediaId !== null,
    active: driver.active,
    plate: vehicle?.plate ?? null,
    brand: vehicle?.brand ?? null,
    model: vehicle?.model ?? null,
  };
}
