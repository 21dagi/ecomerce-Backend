// Writes the variables for each Coolify resource, with new random passwords:
//   node deploy/coolify/make-env.mjs shop.example.com files.example.com
// The files land in deploy/coolify/env/, which Git ignores. Paste each one into
// its resource, then keep them in a password manager and delete the folder.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const [shop, files] = process.argv.slice(2).map((value) => value.toLowerCase());
if (!DOMAIN.test(shop ?? '') || !DOMAIN.test(files ?? '') || shop === files) {
  console.error('Usage: node deploy/coolify/make-env.mjs shop.example.com files.example.com\nTwo different domains, without https:// and without a path.');
  process.exit(1);
}

const folder = join(import.meta.dirname, 'env');
if (existsSync(folder)) {
  // New passwords would lock a running shop out of its own database.
  console.error(`${folder} already exists. Delete it first if you really want new passwords.`);
  process.exit(1);
}

// Letters and digits only: these also go into addresses.
const secret = (bytes) => randomBytes(bytes).toString('hex');
const postgres = secret(24);
const redis = secret(24);
const accessKey = `gibe${secret(6)}`;
const secretKey = secret(24);

const data = {
  POSTGRES_PASSWORD: postgres,
  REDIS_PASSWORD: redis,
  MINIO_ACCESS_KEY: accessKey,
  MINIO_SECRET_KEY: secretKey,
  STOREFRONT_ORIGIN: `https://${shop}`,
};

const api = {
  NODE_ENV: 'production',
  PORT: 4000,
  // The storefront and Coolify's proxy, both on the server's private network.
  TRUST_PROXY: 'loopback,uniquelocal',
  DATABASE_URL: `postgres://gibe:${postgres}@gibe-postgres:5432/gibe`,
  REDIS_URL: `redis://:${redis}@gibe-redis:6379`,
  OSRM_URL: 'http://gibe-osrm:5000',
  // Public, because the upload addresses given to browsers are signed for it.
  MINIO_ENDPOINT: `https://${files}`,
  MINIO_ACCESS_KEY: accessKey,
  MINIO_SECRET_KEY: secretKey,
  MINIO_PUBLIC_BASE_URL: `https://${files}/gibe-public`,
  SESSION_SECRET: secret(32),
  STOREFRONT_ORIGIN: `https://${shop}`,
  ADMIN_ORIGIN: `https://${shop}`,
  DRIVER_LINK_URL: `https://${shop}`,
  // From the Chapa dashboard. The API does not start without them.
  CHAPA_SECRET: '',
  CHAPA_WEBHOOK_SECRET: '',
  CHAPA_WEBHOOK_URL: `https://${shop}/api/proxy/webhooks/chapa`,
  CHAPA_RETURN_URL: `https://${shop}/market/checkout`,
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  // `live` really sends messages, and needs the key.
  SMS_MODE: 'test',
  SMS_API_KEY: '',
  SMS_SENDER_ID: '',
};

const resources = {
  '1-data-stack.env': data,
  '2-api.env': api,
  '3-worker.env': { GIBE_ROLE: 'worker', ...api },
  '4-storefront.env': { API_INTERNAL_URL: 'http://gibe-api:4000' },
};

mkdirSync(folder);
for (const [name, values] of Object.entries(resources)) {
  const text = Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join('');
  writeFileSync(join(folder, name), text, { mode: 0o600 });
}
console.log(`Written to ${folder}:\n  ${Object.keys(resources).join('\n  ')}\n\nGitHub variable for the storefront repository: MEDIA_URL=https://${files}`);
