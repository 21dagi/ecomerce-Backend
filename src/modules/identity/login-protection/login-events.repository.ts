import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../../../common/http/client-info.js';
import { describeError } from '../../../common/errors/describe-error.js';
import type { Database } from '../../../database/database.client.js';
import { DB } from '../../../database/database.tokens.js';
import { loginEvents } from '../../../database/schema/index.js';
import type { UserKind } from '../session/session.types.js';

export type LoginResult = 'success' | 'failed' | 'locked' | 'disabled';

export interface LoginEventInput {
  userKind: UserKind;
  userId: string | null;
  email: string | null;
  provider: 'password' | 'google';
  result: LoginResult;
  client: ClientInfo;
}

/** Durable history of login attempts. Writing it never fails a login. */
@Injectable()
export class LoginEventsRepository {
  private readonly logger = new Logger(LoginEventsRepository.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  async record(event: LoginEventInput): Promise<void> {
    try {
      await this.db.insert(loginEvents).values({
        userKind: event.userKind,
        userId: event.userId,
        email: event.email,
        provider: event.provider,
        result: event.result,
        ip: event.client.ip,
        userAgent: event.client.userAgent,
      });
    } catch (error) {
      this.logger.error(
        `Could not record login event: ${describeError(error)}`,
      );
    }
  }
}
