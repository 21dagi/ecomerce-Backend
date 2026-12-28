import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { RequestStatus } from './delivery-status.js';

export function requestNotFound(): AppError {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That delivery request was not found.',
  );
}

/** The order is with a driver already, so no second one may be asked. */
export function requestOpen(orderNumber: string, driver: string): AppError {
  return new AppError(
    ErrorCode.DELIVERY_REQUEST_OPEN,
    HttpStatus.CONFLICT,
    `${orderNumber} is already with ${driver}. Cancel that request first.`,
  );
}

export function driverUnavailable(name: string, reason: string): AppError {
  return new AppError(
    ErrorCode.DRIVER_UNAVAILABLE,
    HttpStatus.CONFLICT,
    `${name} cannot be assigned: ${reason}.`,
  );
}

export function closed(message: string): AppError {
  return new AppError(
    ErrorCode.DELIVERY_REQUEST_CLOSED,
    HttpStatus.CONFLICT,
    message,
  );
}

const ENDED: Record<RequestStatus, string> = {
  waiting: 'This request is still waiting for an answer.',
  accepted: 'This request was already accepted.',
  declined: 'This request was already declined.',
  expired: 'The time to answer has passed.',
  withdrawn: 'The driver already said they cannot make it.',
  cancelled: 'This request was cancelled.',
};

/** Whoever comes second learns what happened first. */
export function alreadyEnded(status: RequestStatus): AppError {
  return closed(ENDED[status]);
}
