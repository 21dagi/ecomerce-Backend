import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';

const DUPLICATES = [
  {
    constraint: 'drivers_phone_key',
    code: ErrorCode.PHONE_IN_USE,
    path: 'phone',
    message: 'Another driver already uses this phone number.',
  },
  {
    constraint: 'driver_vehicles_plate_key',
    code: ErrorCode.PLATE_IN_USE,
    path: 'vehicle.plate',
    message: 'Another driver already uses this plate.',
  },
  {
    constraint: 'delivery_companies_name_key',
    code: ErrorCode.NAME_IN_USE,
    path: 'name',
    message: 'A company with this name is already registered.',
  },
] as const;

/**
 * Turns a duplicate phone, plate or company name into a 409 that names the
 * form field. `prefix` points at a driver inside a company form: `drivers.2.`
 */
export function duplicateOr(error: unknown, prefix = ''): unknown {
  // Approving an old rejected application after a corrected one was sent.
  if (
    isUniqueViolation(error, 'drivers_self_applicant_key') ||
    isUniqueViolation(error, 'delivery_companies_applicant_key')
  ) {
    return applicationError(
      'This person has sent a newer application. Review that one instead.',
    );
  }
  const found = DUPLICATES.find(({ constraint }) =>
    isUniqueViolation(error, constraint),
  );
  if (!found) return error;
  return new AppError(found.code, HttpStatus.CONFLICT, found.message, [
    { path: `${prefix}${found.path}`, message: found.message },
  ]);
}

export function fieldError(path: string, message: string): AppError {
  return new AppError(
    ErrorCode.VALIDATION_FAILED,
    HttpStatus.BAD_REQUEST,
    message,
    [{ path, message }],
  );
}

export function notFound(what: 'driver' | 'company' | 'application'): AppError {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    `That ${what} was not found.`,
  );
}

export function applicationError(message: string): AppError {
  return new AppError(
    ErrorCode.APPLICATION_STATE_INVALID,
    HttpStatus.CONFLICT,
    message,
  );
}
