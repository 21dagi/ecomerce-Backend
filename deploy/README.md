# Putting the shop online with Coolify

A push to `main` runs the tests, builds an image, publishes it on GitHub (GHCR) and tells Coolify to deploy it. If anything fails, the version that is online stays.

| In Coolify | What it is | Image |
| --- | --- | --- |
| Data | Postgres, Redis, files (MinIO), road distances | `deploy/coolify/data-stack.yml` |
| API | this repository | `ghcr.io/21dagi/ecomerce-backend` |
| Worker | the same image with `GIBE_ROLE=worker` | `ghcr.io/21dagi/ecomerce-backend` |
| Storefront | shop and admin, from the frontend repository | `ghcr.io/21dagi/ecomerce-frontend` |

Only the storefront and the files have a public address. The API has none: the storefront passes requests on to it.

All four go on the **same server** and the same destination, because they talk over Coolify's private network. Plan for 4 GB of memory.

## Set up once

### 1. Addresses

Two DNS `A` records to the server, for example `shop.example.com` and `files.example.com`.

### 2. Images

Push `main` of both repositories and wait until **Actions** is green. The deploy step only warns while Coolify is not connected.

In Coolify, **Servers → your server → Registries → Log in**: GHCR, your GitHub name, and a GitHub token (classic) with only `read:packages`.

### 3. Passwords and settings

```sh
node deploy/coolify/make-env.mjs shop.example.com files.example.com
```

It writes one file for each resource to `deploy/coolify/env/`. Fill in `CHAPA_SECRET` and `CHAPA_WEBHOOK_SECRET` in both `2-api.env` and `3-worker.env`: the API does not start without them. Keep the files in a password manager, then delete the folder.

In Coolify, paste a file under **Environment Variables → Developer view**.

### 4. Data

**+ New → Docker Compose Empty**, and paste `data-stack.yml`.

1. Paste `1-data-stack.env`.
2. Open the `minio` component and set its domain to `https://files.example.com:9000`. The `:9000` is the port inside; visitors do not see it.
3. Deploy, and wait until it is healthy.
4. Open the `postgres` component → **Backups** and add a daily backup, best to an S3 storage outside this server.

### 5. API

**+ New → Docker Image** → `ghcr.io/21dagi/ecomerce-backend:latest`

| Setting | Value |
| --- | --- |
| Domains | empty |
| Ports Exposes | `4000` |
| Network Aliases | `gibe-api` |
| Healthcheck | on, HTTP, port `4000`, path `/health/live`, start period `60` |
| Environment | `2-api.env` |

### 6. Worker

The same image again. Domains empty, Ports Exposes `4000`, Healthcheck **off**, environment `3-worker.env`.

### 7. Storefront

**+ New → Docker Image** → `ghcr.io/21dagi/ecomerce-frontend:latest`

| Setting | Value |
| --- | --- |
| Domains | `https://shop.example.com` |
| Ports Exposes | `3026` |
| Healthcheck | on, HTTP, port `3026`, path `/api/health` |
| Environment | `4-storefront.env` |

### 8. First data

In the API's **Terminal**, with your own email and a password of at least 12 characters:

```sh
SEED_SUPER_ADMIN_EMAIL=you@example.com SEED_SUPER_ADMIN_PASSWORD='...' node dist/database/seed/seed.js
node dist/modules/locations/load-places.js
```

The first adds the categories, settings and your admin account. Sample products stay out unless you add `SEED_SAMPLE_DATA=true`. The second loads the delivery places; the worker measures them within a few minutes.

### 9. Connect GitHub

In Coolify: **Settings → Advanced → API access** on, then **Keys & Tokens → API Tokens**: a token with only `deploy`. The id of a resource is at the end of its **Webhooks → Deploy webhook** address, after `uuid=`.

In both repositories, **Settings → Secrets and variables → Actions**:

| Secret | Backend | Frontend |
| --- | --- | --- |
| `COOLIFY_URL` | `https://coolify.example.com` | the same |
| `COOLIFY_TOKEN` | the token | the same |
| `COOLIFY_RESOURCES` | `api-id,worker-id` | `storefront-id` |

| Variable (frontend only) | Value |
| --- | --- |
| `MEDIA_URL` | `https://files.example.com` |
| `SITE_URL` | `https://shop.example.com` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | only for Google sign-in, the same as `GOOGLE_CLIENT_ID` |

Then run the frontend workflow again: `MEDIA_URL` and the Google id are built into the image.

### 10. Chapa

In the Chapa dashboard, set the webhook to `https://shop.example.com/api/proxy/webhooks/chapa`, with the same secret as `CHAPA_WEBHOOK_SECRET`.

## Afterwards

- **Deploy:** push to `main`. When both repositories change, push the backend first and wait until it is online.
- **Go back:** every commit has its own image. Put its full commit id in **Docker Image Tag** and redeploy. Database changes are not undone, so a migration should always work with the previous version too: add first, remove in a later release.
- **Database changes** and new permissions are applied when the API starts. If that fails, the old version keeps running.
- **New map:** see [tools/maps](../tools/maps/README.md). Push it, wait for the Maps workflow, choose **Pull latest and restart** on the Data stack, then run `load-places.js` as in step 8.
- **Behind Cloudflare's orange cloud,** every visitor would seem to be Cloudflare and share one request limit. Use "DNS only", or tell Coolify's proxy to trust Cloudflare's addresses.
