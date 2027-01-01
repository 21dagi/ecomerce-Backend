# Putting the shop online with Coolify

Every part is its own resource in Coolify, connected through environment variables. A push to `main` runs the tests, builds an image, publishes it on GitHub (GHCR) and tells Coolify to deploy it. If anything fails, the version that is online stays.

| Resource | Image | Public address |
| --- | --- | --- |
| Postgres, Redis | Coolify databases | none |
| MinIO | Coolify service | `https://files.example.com` for its API, port 9000 |
| Road distances | `ghcr.io/21dagi/ecomerce-backend-maps` | none |
| API | `ghcr.io/21dagi/ecomerce-backend` | none |
| Worker | `ghcr.io/21dagi/ecomerce-backend` | none |
| Storefront and admin | `ghcr.io/21dagi/ecomerce-frontend` | `https://shop.example.com` |

Keep them on the **same server and destination**: they reach each other over Coolify's private network. The API needs no address of its own, because the storefront passes requests on to it.

## Set up once

### 1. Before you start

- DNS `A` records for the shop and for MinIO, both to the server.
- Both workflows on GitHub are green (**Actions**). The deploy step only warns while Coolify is not connected.
- **Servers → your server → Registries → Log in**: GHCR, your GitHub name, and a GitHub token (classic) with only `read:packages`.
- A daily backup on the Postgres resource (**Backups**), best to a storage outside this server.

### 2. Road distances

**+ New → Docker Image** → `ghcr.io/21dagi/ecomerce-backend-maps:latest`

Domains empty, Ports Exposes `5000`, Network Aliases `gibe-osrm`, Healthcheck off. No variables. Deploy.

### 3. API

**+ New → Docker Image** → `ghcr.io/21dagi/ecomerce-backend:latest`

| Setting | Value |
| --- | --- |
| Domains | empty |
| Ports Exposes | `4000` |
| Network Aliases | `gibe-api` |
| Healthcheck | on, HTTP, port `4000`, path `/health/live`, start period `60` |
| Environment Variables | [api.env.example](api.env.example), filled in |

Deploy. The tables are created when it starts. Then once, in its **Terminal**:

```sh
node dist/storage/create-buckets.js
SEED_SUPER_ADMIN_EMAIL='you@example.com' SEED_SUPER_ADMIN_PASSWORD='12 characters or more' node dist/database/seed/seed.js
node dist/modules/locations/load-places.js
curl localhost:4000/health/ready
```

They create the storage buckets, then your admin account, categories and settings, then the delivery places. Sample products stay out unless you add `SEED_SAMPLE_DATA=true`. The last one shows whether Postgres, Redis and MinIO are all `up`.

**API documentation for reviewers.** Set `SWAGGER_PASSWORD` (12 characters or more), give this resource a domain such as `https://api.example.com`, and redeploy. Reviewers open `https://api.example.com/docs` with user name `reviewer` and that password. The page lists a customer and four staff accounts that were created for them, with the same password.

They work on the real shop, and one of them can do everything. When the review is over, remove the variable and redeploy: the page closes, and the accounts are disabled and signed out.

### 4. Worker

The same image again. Domains empty, Ports Exposes `4000`, Healthcheck **off**. The same variables as the API, plus `GIBE_ROLE=worker`.

### 5. Storefront

**+ New → Docker Image** → `ghcr.io/21dagi/ecomerce-frontend:latest`

| Setting | Value |
| --- | --- |
| Domains | `https://shop.example.com` |
| Ports Exposes | `3026` |
| Healthcheck | on, HTTP, port `3026`, path `/api/health` |
| Environment Variables | `API_INTERNAL_URL=http://gibe-api:4000` |

### 6. Connect GitHub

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

### 7. Chapa

In the Chapa dashboard, set the webhook to `https://shop.example.com/api/proxy/webhooks/chapa`, with the same secret as `CHAPA_WEBHOOK_SECRET`.

## Demo data for a presentation

In the API's **Terminal**, after the places are loaded and the products are there (`SEED_SAMPLE_DATA=true node dist/database/seed/seed.js`):

```sh
node dist/database/seed/demo.js            # add
node dist/database/seed/demo.js --remove   # take away again
```

It adds made-up customers, drivers, orders in every status, chats, feedback, refunds and campaigns. It does not change stock or send messages. Remove it before the shop opens and before `SMS_MODE=live`: staff actions on demo orders would text made-up numbers.

## Afterwards

- **Deploy:** push to `main`. When both repositories change, push the backend first and wait until it is online.
- **Go back:** every commit has its own image. Put its full commit id in **Docker Image Tag** and redeploy. Database changes are not undone, so a migration should always work with the previous version too: add first, remove in a later release.
- **Database changes** and new permissions are applied when the API starts. If that fails, the old version keeps running.
- **New map:** see [tools/maps](../tools/maps/README.md). Push it, wait for the Maps workflow, redeploy Road distances, then run `load-places.js` again.
- **Behind Cloudflare's orange cloud,** every visitor would seem to be Cloudflare and share one request limit. Use "DNS only", or tell Coolify's proxy to trust Cloudflare's addresses.
