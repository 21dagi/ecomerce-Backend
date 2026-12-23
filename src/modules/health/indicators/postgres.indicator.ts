import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import type { Database } from '../../../database/database.client.js';
import { DB } from '../../../database/database.tokens.js';
import { checkDependency } from './check-dependency.js';

@Injectable()
export class PostgresHealthIndicator {
  private readonly logger = new Logger(PostgresHealthIndicator.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly health: HealthIndicatorService,
  ) {}

  isHealthy(key = 'postgres') {
    return checkDependency(this.health, this.logger, key, async () => {
      await this.db.execute(sql`select 1`);
    });
  }
}
