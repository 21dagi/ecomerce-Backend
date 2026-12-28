import { Injectable } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import type { Transaction } from '../../database/database.client.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { ApplicationsRepository } from './applications.repository.js';
import {
  type CompanyDetails,
  CompaniesRepository,
  type CompanyRow,
} from './companies.repository.js';
import type {
  ApproveCompanyBody,
  CreateCompanyBody,
  PatchCompanyBody,
} from './dto/company.body.js';
import type { ListCompaniesQuery } from './dto/list.query.js';
import { applicationError, duplicateOr, notFound } from './driver-errors.js';
import { mapDriver } from './drivers.mapper.js';
import { DriversRepository } from './drivers.repository.js';
import { DriversService, type PreparedDriver } from './drivers.service.js';

@Injectable()
export class CompaniesService {
  constructor(
    private readonly companies: CompaniesRepository,
    private readonly drivers: DriversRepository,
    private readonly driversService: DriversService,
    private readonly applications: ApplicationsRepository,
  ) {}

  async list(query: ListCompaniesQuery) {
    const { items, total } = await this.companies.list(query);
    return {
      items: items.map(mapCompany),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string) {
    const [row, drivers] = await Promise.all([
      this.companies.findDetails(id),
      this.drivers.listByCompany(id),
    ]);
    if (!row) throw notFound('company');
    return { company: mapCompany(row), drivers: drivers.map(mapDriver) };
  }

  /** The company and its drivers are saved together, or not at all. */
  async create(body: CreateCompanyBody, meta: StaffWriteMeta) {
    const prepared: PreparedDriver[] = [];
    for (const [index, form] of body.drivers.entries()) {
      prepared.push(
        await this.driversService.prepare(
          form,
          { kind: 'staff', id: meta.staffUserId },
          `drivers.${index}.`,
        ),
      );
    }
    const id = await this.drivers.transaction(async (tx) => {
      let company: CompanyRow;
      try {
        company = await this.companies.insert(tx, {
          name: body.name,
          phone: body.phone,
          address: body.address,
          contactPerson: body.contactPerson ?? null,
          declaredDriverCount: body.declaredDriverCount ?? null,
          note: body.note ?? null,
          status: 'approved',
          createdBy: meta.staffUserId,
          reviewedBy: meta.staffUserId,
          reviewedAt: new Date(),
        });
      } catch (error) {
        throw duplicateOr(error);
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'delivery_company.create',
        entity: 'delivery_company',
        entityId: company.id,
        after: { ...auditView(company), drivers: prepared.length },
        ip: meta.ip,
      });
      for (const [index, driver] of prepared.entries()) {
        await this.driversService.insertApproved(
          tx,
          driver,
          meta,
          { companyId: company.id },
          `drivers.${index}.`,
        );
      }
      return company.id;
    });
    return this.get(id);
  }

  async patch(id: string, body: PatchCompanyBody, meta: StaffWriteMeta) {
    await this.drivers.transaction(async (tx) => {
      const before = await this.companies.lock(tx, id);
      if (!before) throw notFound('company');
      try {
        const after = await this.companies.update(tx, id, body);
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'delivery_company.update',
          entity: 'delivery_company',
          entityId: id,
          before: auditView(before),
          after: auditView(after),
          ip: meta.ip,
        });
      } catch (error) {
        throw duplicateOr(error);
      }
    });
    return this.get(id);
  }

  async approve(id: string, body: ApproveCompanyBody, meta: StaffWriteMeta) {
    await this.drivers.transaction(async (tx) => {
      const company = await this.companies.lock(tx, id);
      if (!company) throw notFound('company');
      if (company.status === 'approved') {
        throw applicationError('This company is already approved.');
      }
      try {
        await this.companies.update(tx, id, {
          status: 'approved',
          rejectionReason: null,
          reviewedBy: meta.staffUserId,
          reviewedAt: new Date(),
        });
      } catch (error) {
        throw duplicateOr(error);
      }
      await this.recordReview(tx, company, { status: 'approved' }, meta);
      if (!body.approveDrivers) return;
      for (const driver of await this.drivers.lockPendingOfCompany(tx, id)) {
        await this.driversService.approveLocked(tx, driver, meta);
      }
    });
    return this.get(id);
  }

  /** Its waiting drivers are rejected with it, for the same reason. */
  async reject(id: string, reason: string, meta: StaffWriteMeta) {
    await this.drivers.transaction(async (tx) => {
      const company = await this.companies.lock(tx, id);
      if (!company) throw notFound('company');
      if (company.status !== 'pending') {
        throw applicationError(
          company.status === 'approved'
            ? 'This company is approved. Deactivate it instead.'
            : 'This application was already rejected.',
        );
      }
      await this.companies.update(tx, id, {
        status: 'rejected',
        rejectionReason: reason,
        reviewedBy: meta.staffUserId,
        reviewedAt: new Date(),
      });
      await this.recordReview(
        tx,
        company,
        { status: 'rejected', reason },
        meta,
      );
      for (const driver of await this.drivers.lockPendingOfCompany(tx, id)) {
        await this.driversService.rejectLocked(tx, driver, reason, meta);
      }
    });
    return this.get(id);
  }

  /** Records the decision, and tells the customer who applied, if any. */
  private async recordReview(
    tx: Transaction,
    company: CompanyRow,
    after: { status: 'approved' | 'rejected'; reason?: string },
    meta: StaffWriteMeta,
  ) {
    await writeAudit(tx, {
      staffUserId: meta.staffUserId,
      action:
        after.status === 'approved'
          ? 'delivery_company.approve'
          : 'delivery_company.reject',
      entity: 'delivery_company',
      entityId: company.id,
      before: { status: company.status },
      after,
      ip: meta.ip,
    });
    if (!company.applicantCustomerId) return;
    await this.applications.addEvent(tx, 'application.reviewed', {
      customerId: company.applicantCustomerId,
      name: company.name,
      phone: company.phone,
      approved: after.status === 'approved',
      reason: after.reason ?? null,
    });
  }
}

function mapCompany({
  company,
  applicant,
  driverCount,
  pendingDriverCount,
}: CompanyDetails) {
  return {
    ...auditView(company),
    id: company.id,
    status: company.status,
    source: company.applicantCustomerId ? 'application' : 'staff',
    applicant,
    rejectionReason: company.rejectionReason,
    driverCount,
    pendingDriverCount,
    reviewedAt: company.reviewedAt,
    createdAt: company.createdAt,
  };
}

function auditView(company: CompanyRow) {
  return {
    name: company.name,
    phone: company.phone,
    address: company.address,
    contactPerson: company.contactPerson,
    declaredDriverCount: company.declaredDriverCount,
    note: company.note,
    active: company.active,
  };
}
