/**
 * Loads the places customers can choose: `pnpm places:load`, or
 * `pnpm places:load:prod` in production. Safe to run again after the file in
 * `data/maps` was renewed. The worker then measures the new places.
 */
import { resolve } from 'node:path';
import {
  EnvValidationError,
  loadDotEnvFile,
  parseEnv,
} from '../../config/env.js';
import { databaseEnvSchema } from '../../config/env.schema.js';
import { createDatabase } from '../../database/database.client.js';
import { loadPlaces, readPlaceFile } from './place-file.js';

// `src/modules/locations` and `dist/modules/locations` are both three levels down.
const FILE = resolve(import.meta.dirname, '../../../data/maps/places.tsv.gz');

async function run(): Promise<void> {
  loadDotEnvFile();
  const db = createDatabase(parseEnv(databaseEnvSchema), {
    applicationName: 'gibe-places',
    max: 1,
    statementTimeoutMs: 0,
  });
  try {
    const result = await loadPlaces(db, await readPlaceFile(FILE));
    console.log(
      `${result.loaded} places loaded, ${result.removed} old ones removed.` +
        (result.originAdded ? ' Deliveries start at Bole Dembel.' : '') +
        ' The worker measures the distances within a few minutes. It needs the osrm container.',
    );
  } finally {
    await db.$client.end();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
}
