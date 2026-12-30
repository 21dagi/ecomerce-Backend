import { Injectable } from '@nestjs/common';
import { MediaService } from '../media/media.service.js';
import {
  type ApplicationRef,
  ApplicationsRepository,
} from './applications.repository.js';
import { CompaniesRepository } from './companies.repository.js';
import { applicationError, duplicateOr, notFound } from './driver-errors.js';
import { mapDriver } from './drivers.mapper.js';
import { type DriverDetails, DriversRepository } from './drivers.repository.js';
import { DriversService, type PreparedDriver } from './drivers.service.js';
import type { ApplicationBody } from './dto/application.body.js';
import type { StartLicenceBody } from './dto/driver.body.js';

/** What a signed-in customer does under "Work with us". */
@Injectable()
export class ApplicationsService {
  constructor(
    private readonly applications: ApplicationsRepository,
    private readonly drivers: DriversRepository,
    private readonly companies: CompaniesRepository,
    private readonly driversService: DriversService,
    private readonly media: MediaService,
  ) {}

  async get(customerId: string) {
    const current = await this.applications.findCurrent(customerId);
    return { application: current && (await this.describe(current)) };
  }

  startLicence(body: StartLicenceBody, customerId: string) {
    return this.media.startPrivateUpload('driver_licence', body, {
      kind: 'customer',
      id: customerId,
    });
  }

  async apply(body: ApplicationBody, customerId: string) {
    const uploader = { kind: 'customer', id: customerId } as const;
    const prepared: { driver: PreparedDriver; path: string }[] = [];
    if (body.kind === 'self') {
      const driver = await this.driversService.prepare(body, uploader);
      prepared.push({ driver, path: '' });
    } else {
      for (const [index, form] of body.drivers.entries()) {
        const path = `drivers.${index}.`;
        const driver = await this.driversService.prepare(form, uploader, path);
        prepared.push({ driver, path });
      }
    }

    await this.drivers.transaction(async (tx) => {
      await this.applications.lockCustomer(tx, customerId);
      const current = await this.applications.findCurrent(customerId, tx);
      if (current && current.status !== 'rejected') {
        throw applicationError('You already sent an application.');
      }
      let companyId: string | null = null;
      if (body.kind === 'company') {
        try {
          const company = await this.companies.insert(tx, {
            name: body.name,
            phone: body.phone,
            address: body.address,
            contactPerson: body.contactPerson ?? null,
            declaredDriverCount: body.declaredDriverCount ?? null,
            status: 'pending',
            applicantCustomerId: customerId,
          });
          companyId = company.id;
        } catch (error) {
          throw duplicateOr(error);
        }
      }
      for (const { driver, path } of prepared) {
        const { form, vehicle } = driver;
        try {
          await this.drivers.insert(
            tx,
            {
              companyId,
              name: form.name,
              phone: form.phone,
              availableDays: form.availableDays,
              licenceMediaId: form.licenceId ?? null,
              status: 'pending',
              applicantCustomerId: customerId,
            },
            vehicle,
          );
        } catch (error) {
          throw duplicateOr(error, path);
        }
      }
      await this.applications.addEvent(tx, 'application.submitted', {
        kind: body.kind,
        name: body.name,
      });
    });
    return this.get(customerId);
  }

  /** Only while it waits. Nothing of it is kept, the licences included. */
  async withdraw(customerId: string) {
    const licences = await this.drivers.transaction(async (tx) => {
      await this.applications.lockCustomer(tx, customerId);
      const current = await this.applications.findCurrent(customerId, tx);
      if (!current) throw notFound('application');
      // Read again under a lock: staff may be reviewing it right now.
      const row =
        current.kind === 'self'
          ? await this.drivers.lock(tx, current.id)
          : await this.companies.lock(tx, current.id);
      if (row?.status !== 'pending') {
        throw applicationError('This application was already reviewed.');
      }
      return this.applications.remove(tx, current);
    });
    for (const id of licences) await this.media.deleteLicence(id);
    return this.get(customerId);
  }

  /** Never includes what only staff may see, such as their notes. */
  private async describe({ kind, id }: ApplicationRef) {
    const company =
      kind === 'company' ? await this.companies.findDetails(id) : null;
    const rows =
      kind === 'company'
        ? await this.drivers.listByCompany(id)
        : [await this.drivers.findDetails(id)].filter((row) => row !== null);
    const review = company?.company ?? rows[0]?.driver;
    // Withdrawn between the two reads.
    if (!review) return null;
    return {
      kind,
      status: review.status,
      rejectionReason: review.rejectionReason,
      submittedAt: review.createdAt,
      company: company
        ? {
            name: company.company.name,
            phone: company.company.phone,
            address: company.company.address,
            contactPerson: company.company.contactPerson,
            declaredDriverCount: company.company.declaredDriverCount,
          }
        : null,
      drivers: rows.map(applicantView),
    };
  }
}

function applicantView(row: DriverDetails) {
  const driver = mapDriver(row);
  return {
    name: driver.name,
    phone: driver.phone,
    availableDays: driver.availableDays,
    vehicle: driver.vehicle,
    hasLicence: driver.hasLicence,
    status: driver.status,
    rejectionReason: driver.rejectionReason,
  };
}
