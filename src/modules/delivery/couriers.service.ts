import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { PatchCourierBody, UpsertCourierBody } from './dto/upsert-courier.body.js';
import { CouriersRepository } from './couriers.repository.js';

@Injectable()
export class CouriersService {
  constructor(private readonly couriers: CouriersRepository) {}

  async list() {
    const [rows, counts] = await Promise.all([
      this.couriers.list(),
      this.couriers.counts(),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        vehicle: row.vehicle ?? '',
        active: row.active,
        dispatchedCount: countOf(counts, row.id, 'in_transit'),
        deliveredCount: countOf(counts, row.id, 'delivered'),
      })),
    };
  }

  async create(body: UpsertCourierBody) {
    const phone = requirePhone(body.phone);
    const row = await this.couriers.insert({
      name: body.name,
      phone,
      vehicle: body.vehicle?.trim() || null,
      active: body.active ?? true,
    });
    return { courier: mapCourier(row) };
  }

  async patch(id: string, body: PatchCourierBody) {
    const existing = await this.couriers.find(id);
    if (!existing) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That courier was not found.',
      );
    }
    const phone = body.phone ? requirePhone(body.phone) : undefined;
    const row = await this.couriers.update(id, {
      name: body.name,
      phone,
      vehicle:
        body.vehicle === undefined ? undefined : body.vehicle.trim() || null,
      active: body.active,
    });
    return { courier: mapCourier(row!) };
  }

  async remove(id: string) {
    const existing = await this.couriers.find(id);
    if (!existing) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That courier was not found.',
      );
    }
    await this.couriers.remove(id);
  }
}

function requirePhone(raw: string): string {
  const phone = normalizeEtPhone(raw);
  if (!phone) {
    throw new AppError(
      ErrorCode.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      'Enter a phone number like 0911234567.',
    );
  }
  return phone;
}

function mapCourier(row: {
  id: string;
  name: string;
  phone: string;
  vehicle: string | null;
  active: boolean;
}) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    vehicle: row.vehicle ?? '',
    active: row.active,
  };
}

function countOf(
  rows: Array<{ courierId: string | null; status: string; count: number }>,
  courierId: string,
  status: string,
) {
  return (
    rows.find((row) => row.courierId === courierId && row.status === status)
      ?.count ?? 0
  );
}
