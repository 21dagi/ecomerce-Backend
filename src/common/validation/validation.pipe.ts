import {
  HttpStatus,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import { AppError } from '../errors/app-error.js';
import { ErrorCode } from '../errors/error-codes.js';

type SchemaIssue = Parameters<
  NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>
>[0][number];

export interface ValidationIssue {
  /** Dotted path of the failing field, e.g. `items.0.quantity`. Empty for the root. */
  path: string;
  message: string;
}

function toValidationIssue(issue: SchemaIssue): ValidationIssue {
  const path = (issue.path ?? [])
    .map((segment) =>
      String(typeof segment === 'object' ? segment.key : segment),
    )
    .join('.');
  return { path, message: issue.message };
}

/**
 * Global pipe: validates every parameter declared with a Standard Schema (Zod),
 * e.g. `@Body({ schema: LoginBody })`. Failures become
 * `400 VALIDATION_FAILED` with one `{ path, message }` entry per issue.
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Request validation failed.',
        issues.map(toValidationIssue),
      ),
  });
}
