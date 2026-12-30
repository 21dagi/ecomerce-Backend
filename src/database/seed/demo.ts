/**
 * Made-up customers, drivers, orders and chats for a presentation:
 * `node dist/database/seed/demo.js`, and `--remove` takes them away again.
 * Real data is not changed. Remove it before the shop opens.
 */
import { Redis } from 'ioredis';
import { EnvValidationError, loadEnv } from '../../config/env.js';
import { createDatabase } from '../database.client.js';
import { addDemo, DemoError, hasDemo, removeDemo } from './demo.seed.js';

async function run(): Promise<void> {
  const env = loadEnv();
  const db = createDatabase(env, {
    applicationName: 'gibe-demo',
    max: 1,
    statementTimeoutMs: 0,
  });
  try {
    if (process.argv.includes('--remove')) {
      const removed = await db.transaction(async (tx) => {
        if (!(await hasDemo(tx))) return false;
        await removeDemo(tx);
        return true;
      });
      console.log(removed ? 'Demo data removed.' : 'There is no demo data.');
    } else {
      const added = await db.transaction((tx) => addDemo(tx, env));
      console.log(
        `Demo data added: ${added.orders} orders, ${added.customers} customers, ` +
          `${added.drivers} drivers, ${added.companies} delivery companies, ` +
          `${added.chats} chats, ${added.reviews} reviews.\n` +
          'Take it away again with --remove, before the shop opens.',
      );
    }
  } finally {
    await db.$client.end();
  }
  await forgetCatalog(env.REDIS_URL);
}

/** So the stars of the products show at once. */
async function forgetCatalog(url: string): Promise<void> {
  const redis = new Redis(url, { maxRetriesPerRequest: 1 });
  try {
    const keys = await redis.keys('catalog:*');
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}

try {
  await run();
} catch (error) {
  console.error(
    error instanceof EnvValidationError || error instanceof DemoError
      ? error.message
      : error,
  );
  process.exitCode = 1;
}
