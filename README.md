# ctrl-alt-elite-backend
Ctrl Alt Elite Backend

## Microsoft Entra staff sign-in

Entra staff sign-in is **disabled by default** and has not been rolled out.
When enabled, staff use Microsoft sign-in; customer password login is unchanged.
Local staff password login and existing password-only staff tokens are rejected.
The website retains its existing database-backed staff roles.

The frontend uses the authorization-code flow with PKCE, state and nonce.
The backend validates the Microsoft-signed ID token for the configured
single tenant and app, accepts it only once, and requires a separately approved
link to an existing staff account. Linking uses the Entra user **object ID**,
not email or display name. Removing a link invalidates the site's staff sessions.

For a **test environment only**:

1. Have an Entra administrator register a single-tenant web app with the exact
   frontend callback URI. The local test registration uses
   `http://localhost:3000/auth/microsoft/callback`.
2. Before enabling sign-in, have the tenant administrator verify that the
   appropriate MFA/Conditional Access policies actually apply to the app and
   test accounts. Entra sign-in alone does not guarantee MFA.
3. Back up the test database and apply migrations to that database only, using
   its explicitly verified `DATABASE_URL` and `npm run db:deploy`.
4. On both services configure `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID`. The
   frontend also needs `ENTRA_CLIENT_SECRET` and `ENTRA_REDIRECT_URI`; store
   credentials in an approved secret store, never in source control or logs.
5. After independently verifying each person's identity and Entra object ID,
   an authorised operator with database access can run `npm run build` then
   `node dist/link-staff-entra.js` interactively. Enter `LINK` or `UNLINK` and
   an approved change reference without secrets. Changes and their references
   are recorded in `StaffEntraLinkAudit`; restrict database and log access and
   retain independent operator/change records. The command refuses to overwrite
   an existing link: unlink the verified old identity before linking a new one.
6. Only after accounts are linked, enable `ENTRA_STAFF_ENABLED=true` on both
   services in a coordinated test deployment and test staff and customer login,
   MFA, denied/unlinked access, unlinking and recovery with a real account.

The local website session lasts up to one hour. Disabling an account in Entra
does not immediately revoke an already-issued website session: unlink the
identity to revoke it locally, and follow the organisation's Entra recovery and
account-revocation procedures. Local logout does not sign out of Microsoft.

Do not enable this in Azure production without an approved rollout, a durable
database, recovery plan, secure app credentials and a security review. The
current Azure Terraform config uses an `EmptyDir` PostgreSQL volume; data can
be lost when the container app is replaced. Fix and verify persistence before
relying on staff identity links. No live database migration is performed by
these instructions.

## Dependency updates

[Dependabot](.github/dependabot.yml) checks weekly for updates to npm
dependencies, GitHub Actions, the root Dockerfile and the dev and prod
Terraform configurations. Related Prisma npm packages are grouped in one PR.

Dependabot PRs run the normal test, build and image scan jobs, but skip the
Azure-dependent Terraform plan and preview-image publishing jobs because
Dependabot workflows do not receive ordinary Actions secrets. Review
Terraform changes with a plan using trusted credentials before merging;
prod Terraform changes require a separate prod plan.

## CI image publishing

[The CI workflow](.github/workflows/ci.yml) runs checks and builds the Docker
image for pull requests and pushes to `main` or `master`.

- Pushes to `main` publish their commit tag to ACR independently. A separate
  job updates `latest`, with only one such job running at a time. Immediately
  before pushing `latest`, it checks that the run's commit still matches the
  current `main` HEAD. Older runs keep their commit tags but skip updating
  `latest`; a failed HEAD lookup fails the update.
- Adding the `publish-image` label to a same-repository PR publishes
  `pr-<PR number>-<github.sha>` after checks pass. For PR runs, `github.sha`
  identifies GitHub's tested merge commit. Preview publishing does not update
  `latest` or deploy the application.
- New commits do not automatically publish while the label remains attached.
  Remove and re-add the label to request another preview. Other label additions
  and fork PRs do not publish.

The PR image is built without Azure login, saved as a GitHub artifact for seven
days, then downloaded and pushed by a separate job. Check the publishing job in
GitHub Actions and the matching tag in Azure Container Registry to verify a push.

Repository variables are `ACR_CTRL` (the short registry name),
`ACR_LOGIN_SERVER`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and
`AZURE_SUBSCRIPTION_ID`. The app registration uses OIDC credentials for both
`main` and pull requests, with `AcrPush` on the registry. This grants
registry-wide push access: labels are workflow controls, not Azure permission
boundaries. Terraform also uses this identity and requires access to the
remote-state container and permissions to manage its Azure resources; `AcrPush`
alone is insufficient. Only main pushes apply, but trusted PR runs using this
identity receive the same Azure permissions, so protect workflow changes.

### Cleaning up unused ACR images

[The ACR cleanup workflow](.github/workflows/acr-cleanup.yml) runs every night
at 23:00 UTC. It examines the `ctrl-alt-elite-frontend` and
`ctrl-alt-elite-backend` repositories and deletes only manifests that are
older than 7 days and whose immutable digest is not referenced by a supported
deployment.

The workflow lists every Container App visible to the Azure identity, checks
all active and inactive revisions, and combines the image references from both
the current app templates and revision templates, including init containers.
New deployments resolve mutable tags to immutable digests before Terraform, so
the `FRONTEND_IMAGE` and `BACKEND_IMAGE` repository variables can remain unset.
Container Apps do not record which digest an older mutable tag resolved to when
a revision was created. Therefore, if cleanup finds a mutable Container App or
retained-revision reference, it protects every manifest in that repository.
Cleanup can continue for other repositories, but no destructive action is
taken in the affected repository until the mutable revision is removed.

The workflow also reads every retained OCI image index or Docker manifest list and
recursively protects its child platform manifests, including children of
indexes retained only because they are less than 7 days old. The run aborts
before deleting anything if a required app is missing, a revision cannot be
read, an index child cannot be read, or
the protected digest set changes during the pre-delete recheck. Images
belonging to other repositories in the same ACR are ignored by this cleanup.

Manual runs default to dry-run mode and report each manifest's repository,
digest, age, and keep/delete reason without changing ACR. Scheduled runs
perform deletion automatically. The required app names are the dev and prod
frontend/backend Container Apps; newly discovered Container Apps in the
subscription are also inspected.

The Azure identity configured by `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and
`AZURE_SUBSCRIPTION_ID` needs:

- read access to Container Apps and all their revisions in the subscription;
- `AcrDelete` on the registry, in addition to its existing ACR read/push
  permissions.

Before relying on the schedule, run **Clean up unused ACR images** from the
Actions tab with dry-run enabled and confirm that the current dev and prod
frontend/backend digests are marked as protected. The process only protects
deployments it can discover in the selected Azure subscription. ACR and
Container Apps do not expose an atomic cross-resource lock, so the workflow
uses a second inventory immediately before deletion to minimize, but not
eliminate, the deployment-change race.

## Azure dev database

The dev backend uses the `ctrl_alt_elite_dev` database on the shared Azure
Database for PostgreSQL Flexible Server, managed separately in
[my-infrastructure/shared-database](my-infrastructure/shared-database/README.md).
It connects as the `ctrl_alt_elite_dev` role over TLS
(`sslmode=require`); that role cannot connect to the prod database. Set the
`DATABASE_PASSWORD` GitHub secret to the role's password. The server hostname
is `database_host` in [dev.tfvars](my-infrastructure/dev.tfvars).

Data persists across deployments, revisions and restarts, and the server keeps
7 days of point-in-time backups. At startup the backend applies Prisma
migrations and adds any missing sample products and translations
(`INITIALIZE_CATALOGUE_ONLY=true`) without overwriting existing rows. Because
migrations run on every merge against persistent data, review them for data
loss before merging.

The demo customer (`demo@example.com`) is only created by the full seed. To
create it once on a fresh database, open the backend Container App's console
(*Monitoring → Console*, container `backend`, `/bin/sh`) and run
`INITIALIZE_CATALOGUE_ONLY=false node dist/seed.js`. Don't run it again: it
resets the seeded products' fields. Its password is known, so use it only in
an appropriately restricted test environment, as both dev app ingresses are
public. Do not use real or sensitive data in dev.

By default, the **Terraform dev** CI job deploys whatever the `latest` tag of
`ctrl-alt-elite-backend` and `ctrl-alt-elite-frontend` points to in ACR,
pinned by digest (the resolved references are shown in the job summary). On a
push to `main` it waits for **Update latest image tag**, so a backend merge
deploys its own new image automatically. After a frontend merge, wait for the
frontend's **Update latest frontend image tag** job, then run the **CI**
workflow on `main` here from the Actions tab (**Run workflow**). Do not set the images in
[dev.tfvars](my-infrastructure/dev.tfvars): `-var-file` values override the
`TF_VAR_*` variables. For local Terraform runs, export
`TF_VAR_backend_image` and `TF_VAR_frontend_image` first. A successful Terraform apply alone does
not prove startup succeeded. Check the backend logs in Azure, then
request `/api/products` from the backend and verify the frontend shows products.

## Prod Container Apps

[my-infrastructure/prod](my-infrastructure/prod) is a separate Terraform
configuration with its own state key (`backend-prod.tfstate`). It manages the
prod foundation and both Container Apps. Only the frontend has public ingress;
it calls the backend within the same Container Apps environment.

The prod backend uses the `ctrl_alt_elite_prod` database on the shared Azure
Database for PostgreSQL Flexible Server, managed separately in
[my-infrastructure/shared-database](my-infrastructure/shared-database/README.md).
It connects as the `ctrl_alt_elite_prod` role over TLS; data persists across
promotions and restarts, with 7 days of point-in-time backups.

Before deploying the apps:

- Grant `id-ctrl-alt-elite-prod` `AcrPull` on the registry and
  `Key Vault Secrets User` on `CtrlVaultElite-Prod`. These grants are managed
  outside Terraform.
- Set `jwt-secret` (shared by both prod apps, not reused from dev) in the prod
  vault. Set `database-url` to
  `postgresql://ctrl_alt_elite_prod:<url-encoded-password>@psql-ctrl-alt-elite.postgres.database.azure.com:5432/ctrl_alt_elite_prod?sslmode=require`,
  using the `ctrl_alt_elite_prod` role password. Terraform references the
  secret URLs, not their values.

From the backend repository root, with `TF_DATA_DIR` unset, set
`TF_VAR_frontend_image` and `TF_VAR_backend_image` to the full ACR references
for the versions tested in dev (use digests or commit-SHA tags, not `latest`).
These two variables are used when Terraform creates the apps. For existing
apps, Terraform leaves those application images to the promotion workflow
and still manages all other settings.
Use a backend image built with `INITIALIZE_CATALOGUE_ONLY` support.
To preview the infrastructure configuration locally, run:

```bash
terraform -chdir=my-infrastructure/prod init -reconfigure &&
  terraform -chdir=my-infrastructure/prod plan -var-file=prod.tfvars
```

At startup the prod backend applies migrations and loads missing sample
products and translations without overwriting existing rows or creating the
demo customer. Older backend images ignore `INITIALIZE_CATALOGUE_ONLY` and
still need manual initialization.
After deployment, check `/health` and `/api/products` via the `frontend_url`
output and confirm the backend's ingress is internal.

### Promote a tested release

Once both intended images are tagged `latest` in ACR, manually run **CI** on
`main`. No image inputs or repository variables are needed. The **Terraform
dev** job resolves both tags to digests, deploys and verifies that exact pair
in dev, and tests `/health` and `/api/products`. Only after the checks pass
does it upload `release-manifest.json` with the CI run and commit, both image
digests, and the dev test results. Later changes to `latest` do not affect
that manifest. Pushes to `main` still deploy to dev automatically, but do
not produce a release manifest or deploy to prod.

**One-time setup:**

- No GitHub environments are needed. Dispatching the workflow on `main`
  with `action=apply` deploys to prod. Reviewing an image plan is a manual
  step, not an independent approval gate. Protect `main` with reviewed merges
  and restrict repository write access.
- The **Terraform dev** job uses its existing `AZURE_CLIENT_ID`. It needs read
  access to the dev Container App revisions and ACR image metadata in addition
  to its existing deployment permissions.
- Set `AZURE_PROD_CLIENT_ID` to the dedicated prod deployment identity,
  federated to the backend repository's `main` branch. The workflow also
  uses `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`. An Azure admin should
  create a custom role with these actions and no data actions, then assign it
  to the deployment identity separately on `ctrl-alt-elite-frontend-prod`
  and `ctrl-alt-elite-backend-prod` in `rg-ctrl-alt-elite-tf-prod`:

  | Azure action | Purpose |
  | --- | --- |
  | `Microsoft.App/containerApps/read` | Read the configured image and rollout status |
  | `Microsoft.App/containerApps/write` | Update the existing app |
  | `Microsoft.App/containerApps/revisions/read` | Verify which revision is serving traffic |

  Make the role assignable in the prod resource group, but **do not assign
  it at resource-group or subscription scope**. Remove any broader grants
  from the prod deployment identity once the scoped grants are in place.
  If Azure reports a linked-resource authorization error, grant only the
  action it names at the linked resource's scope (for example,
  `Microsoft.App/managedEnvironments/join/action` on `cae-ctrl-alt-elite-prod`).
  Promotion does not need Terraform state, ACR, Key Vault, or role management
  access. The apps' runtime identity still needs its existing ACR and
  Key Vault grants. Azure RBAC cannot limit `containerApps/write` to image
  fields; the workflow limits what it changes.
- **OIDC limitation:** Any job on `main` with `id-token: write`, including
  dev CI, can request the same branch subject. Workflow-level isolation is
  not configured here.

**Deploy:**

1. Review the digest pair in the successful manual **CI** run that uploaded the
   dev manifest. Run **Promote release to prod** on `main` with `action=plan`
   and that CI run ID as `release_run_id`. The plan shows the exact two
   digests and does not sign in to Azure.
2. Review the plan summary. Run the workflow again with `action=apply` and the
   **promotion plan's run ID** as `plan_run_id`. Plans expire after one day;
   create a fresh plan if `main` moves. Apply updates only the named `backend`
   and `frontend` containers whose images differ. It does not rebuild or resolve
   `latest`.
3. Check the run summary for the prod URL, both live digests and the smoke
   test results. The updates are sequential, not atomic. If the run fails,
   check the live revisions before retrying in a new run. To roll back, plan
   and apply an earlier known-good CI run. Dev manifest artifacts are retained
   for up to 90 days; the referenced digests must still exist in ACR.

Prod data persists across promotions, but each new backend revision applies
its Prisma migrations to it. Rolling back the image does not roll back a
migration, so review migrations for data loss before promoting.

## Connecting the product frontend

Run the backend on port `3001` and the frontend on port `8080`.
Copy [.env.example](.env.example) to `.env` if needed, replace the local database
password and set the matching `DATABASE_URL`. The backend settings are as follows:

```ini
PORT=3001
FRONTEND_ORIGIN=http://localhost:8080
```

Optionally set `ENABLE_TEST_ERRORS=true` to expose `GET /api/test-error`, which
always returns HTTP 500. Use it to check that dashboards and the 5xx alert work.
It is off unless set, and Terraform only allows it in the dev environment.

In the frontend's `.env`, set:

```ini
PORT=8080
BACKEND_ORIGIN=http://localhost:3001
```

Prepare the backend database and start the API:

```sh
npm run db:up
npm run db:deploy
npm run db:generate
npm run db:seed
npm run dev
```

The seed command upserts three placeholder products with bundled 640 x 480 SVG
illustrations from [prisma/images](prisma/images); it does not delete other
products. Re-run `npm run db:seed` to replace the old single-pixel seed images.
The illustrations are stored in PostgreSQL, so no external image host is needed.
Start the frontend with `npm run dev` in its own repository, then open
`http://localhost:8080/products`. The frontend server fetches the real backend;
both processes must be running.

`GET http://localhost:3001/api/products` returns
`{ "products": [...], "facets": {...}, "appliedFilters": {...} }` (see
[Filtering and sorting products](#filtering-and-sorting-products)).
Each product has `id`, `name`, `category`, `description`, numeric `price`, `stock`,
`createdAt` and an `image` string. Images stored in the database can be PNG, JPEG or WebP
bytes, or SVG documents beginning with `<svg`. The API detects binary formats
from their file signatures, not filenames, and returns a base64 data URL with
the matching `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml` media type
for HTML image elements. This is format detection, not full image validation.
Nunjucks templates can display the returned value using
`<img src="{{ product.image }}" alt="{{ product.name }}">`; no conversion or
`safe` filter is needed. Existing stored JPEG/WebP images need no migration or
re-seeding after this backend update.
Unsupported image data is logged and returns HTTP 500 rather than a broken URL.
The single-product endpoint, `GET /api/products/:id`, uses the same product shape
inside `{ "product": ... }`. Existing products receive category `Uncategorised`
and an empty description during migration; populate these fields with your own
catalogue content. Database failures return HTTP 500, allowing the frontend to
show its temporary-unavailable message.

`GET /api/products/popular?limit=6` feeds the homepage conveyor belt. It returns
`{ "products": [{ "id", "name", "price", "imageUrl" }] }`, where `price` is a
2 decimal place string such as `"24.99"`. Only in-stock products are included,
ranked by total units ordered (unpaid and cancelled orders do not count). If
too few products have been ordered, the
remaining slots are filled with the newest in-stock products. `limit` defaults
to 6 and is capped at 20; a missing or invalid value uses the default. It is
served by the catalogue controller, service and repository.

### Filtering and sorting products

`GET /api/products` and `GET /api/products/search?q=...` both accept these
optional query parameters, which can be combined
([src/models/product_filter_model.ts](src/models/product_filter_model.ts)):

| Parameter | Example | Meaning |
| --- | --- | --- |
| `stock` | `stock=in`, `stock=out` | In-stock and/or out-of-stock products. Both, or neither, shows everything. |
| `category` | `category=Bags&category=Footwear` | Products in any of these categories (repeat for several). |
| `minPrice`, `maxPrice` | `minPrice=10&maxPrice=25` | Price range in pounds, inclusive. A reversed range is swapped. |
| `sort` | `sort=price-asc` | `recommended` (default), `price-asc`, `price-desc`, `newest`, `oldest`, `most-bought`, `name-asc` or `name-desc`. |

Bad values are ignored rather than rejected, like the search term.
`recommended` keeps the existing order (name order, or search relevance) with
in-stock products first. `most-bought` ranks by total units ordered (excluding
unpaid and cancelled orders), then name.

Both responses also include:

- `facets`: the options for the products that matched before filtering:
  `total`, `categories` (`[{ "name", "count" }]`), `stock` (`{ "in", "out" }`)
  and `priceRange` (`{ "min", "max" }` in pounds, or `null`). Each count
  respects the other active filters but not its own, so it shows what ticking
  that option would add.
- `appliedFilters`: the filters that were actually used, after cleaning:
  `{ "stock", "categories", "minPrice", "maxPrice", "sort" }`.

Search results also include each product's `category`.

### Product translations

The `ProductTranslation` table stores a product's name and description in Welsh (`cy`), Irish (`ga`) or French (`fr`). English stays on the `Product` row.

- `GET /api/product-translations?lang=fr` returns `{ "locale": "fr", "translations": { "<productId>": { "name", "description" } } }`. An unsupported `lang` returns 400.
- `GET /api/search?q=...&lang=fr` matches the English and French names.

`npm run db:seed` loads the translations from [prisma/product_translations.ts](prisma/product_translations.ts). Products without a translation are shown in English.

## Catalogue architecture

The catalogue uses separate layers so database access and product preparation
can be tested without starting an HTTP server:

- [Router](src/routes/catalog_routes.ts): creates the layers and maps URLs to handlers.
- [Controller](src/controllers/catalog_controller.ts): reads request parameters and sends
  HTTP status codes and JSON responses.
- [Service](src/service/catalog_service.ts): prepares products for the API, including
  converting PNG/JPEG/WebP/SVG image bytes into data URLs.
- [Repository](src/repo/catalog_repository.ts): runs Prisma queries, selecting the
  catalogue fields and ordering the product list by name.

The controller receives a service, and the service receives a repository.
Tests can supply lightweight replacements for those dependencies. Errors
propagate to the existing shared error handler; missing products still return
404, and database or unsupported-image failures still return 500.
## Customer API (admin)

Customer validation limits, pagination defaults, sort options and messages are
defined in [customer resources](src/resources/customer_resources.ts).

Customer APIs require a valid login token and the current database role `ADMIN`
or `CUSTOMER_SERVICE`. Both `/api/admin/customers` and the existing
`/api/customers` URLs are protected, including their `/{id}` endpoints.
`CUSTOMER_SERVICE` can only read customers; `PUT` endpoints are `ADMIN` only.

Staff roles and the admin namespace:

| Endpoint | `ADMIN` | `CUSTOMER_SERVICE` | `INVENTORY_MANAGEMENT` |
| --- | --- | --- | --- |
| `/api/admin/profile`, `/api/admin/change-password` | yes | yes | yes |
| `GET /api/admin/customers[/:id]` | yes | yes | 403 |
| `PUT /api/admin/customers/:id[/password]` | yes | 403 | 403 |
| `/api/admin/support/tickets/**` | yes | yes | 403 |
| `GET /api/admin/orders[/:id]` | yes | yes | 403 |
| `GET /api/admin/reports/**` | yes | 403 | 403 |
| `/api/admin/inventory/**` | yes | 403 | yes |
| Any other `/api/admin/**` endpoint | yes | 403 | 403 |

Inventory endpoints (`requireInventory`, `ADMIN` or `INVENTORY_MANAGEMENT`):

- `GET /api/admin/inventory/dashboard`: summary counts and the low-stock list.
- `GET /api/admin/inventory` and `GET /api/admin/inventory/low-stock`: products
  with `stock`, `lowStockThreshold`, `outOfStock`, `lowStock` and `status`
  (`IN_STOCK`, `LOW_STOCK`, `OUT_OF_STOCK`).
- `PATCH /api/admin/inventory/:id/stock` with `{ "stock": 12, "lowStockThreshold": 5 }`
  (`lowStockThreshold` optional; each product has its own, default 10).
- `PATCH /api/admin/inventory/:id/out-of-stock` with `{ "outOfStock": true }`. A
  product with this flag cannot be added to a basket (409) and is reported as not
  in stock by search, even if its stock is above zero. Updating stock does not
  clear the flag.

A product is low stock when `stock <= lowStockThreshold` or it is out of stock.

Staff-accessible routes are listed explicitly in `src/app.ts` (`requireStaff` for
customer service, `requireAnyStaff` for shared profile routes, `requireInventory`
for inventory); everything else under `/api/admin` falls through to an
`ADMIN`-only guard, so new admin endpoints are denied to other roles by default.
To add a role (for example Finance), add it to the `Role` enum and
`supportedRoles`, then add it to the relevant `requireRole` lists in the
authorization middleware.

## Admin orders and sales reports

All three endpoints send `Cache-Control: no-store`, return `401` for a missing
or invalid token and `403` for the wrong role, and report validation problems as
`400` with `{ "message": "..." }`. Money is always integer pence
(`order.order_total` is stored in pounds and converted with
`Math.round(order_total * 100)`; line prices come from
`order_products.unit_price_pence`). Responses never include password hashes or
other user fields.

| Endpoint | Roles |
| --- | --- |
| `GET /api/admin/orders`, `GET /api/admin/orders/:id` | `ADMIN`, `CUSTOMER_SERVICE` |
| `GET /api/admin/reports/sales` | `ADMIN` only |

### `GET /api/admin/orders`

Optional query parameters (anything invalid returns `400`):

| Parameter | Values | Default |
| --- | --- | --- |
| `search` | up to 200 characters. Case-insensitive match on the customer's first name, last name, "first last", or email (the order's checkout details or the account), or the start of the order id. Dashes in the id are ignored, so the 8 characters shown in the UI (for example `6C0D342D`) work. | none |
| `status` | `PENDING`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED` | all |
| `sort` | `newest`, `oldest`, `totalDesc`, `totalAsc` (ties broken by id so paging is stable) | `newest` |
| `page` | integer >= 1 | `1` |
| `pageSize` | integer 1 to 100 | `10` |

```json
{
  "orders": [
    {
      "id": "6c0d342d-3f30-475d-8a13-2742cf09c105",
      "customerName": "Sam Jones",
      "customerEmail": "sam@example.com",
      "status": "PENDING",
      "totalPence": 6047,
      "itemCount": 3,
      "createdAt": "2026-11-04T10:00:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 10,
  "total": 1,
  "totalPages": 1
}
```

`itemCount` is the sum of the line quantities. `total` is the count after
filters and `totalPages` is `ceil(total / pageSize)` (`0` when there are no
matches). A page past the end returns an empty `orders` array with `total` and
`totalPages` still correct.

### `GET /api/admin/orders/:id`

Returns `400` if `:id` is not a UUID and `404` if the order does not exist.

```json
{
  "order": {
    "id": "6c0d342d-3f30-475d-8a13-2742cf09c105",
    "status": "PENDING",
    "createdAt": "2026-11-04T10:00:00.000Z",
    "totalPence": 6047,
    "customer": {
      "id": "…",
      "name": "Sam Jones",
      "email": "sam@example.com",
      "phone": "07700900123"
    },
    "delivery": {
      "option": "Express delivery",
      "pricePence": 499,
      "addressLine1": "1 High Street",
      "addressLine2": null,
      "town": "Belfast",
      "postcode": "BT1 1AA"
    },
    "items": [
      { "productId": "…", "name": "Desk Lamp", "quantity": 2, "unitPricePence": 2499 }
    ]
  }
}
```

The customer name, email and phone come from the order's own checkout details
when present, otherwise from the account (`phone` can then be `null`).
`delivery.option` is the readable delivery option name, falling back to the
stored value, or `null`. Orders placed before checkout existed have `null`
address fields.

### `GET /api/admin/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD`

Both dates are required, must be real calendar dates with `from <= to`, and
may span at most 366 days (inclusive). The range is inclusive and in UTC, from
`from` 00:00:00Z to the end of the `to` day.

```json
{
  "range": { "from": "2026-11-01", "to": "2026-11-05" },
  "summary": {
    "totalOrders": 3,
    "totalRevenuePence": 6000,
    "averageOrderValuePence": 2000,
    "unitsSold": 7
  },
  "ordersByStatus": [{ "status": "PENDING", "count": 2 }],
  "dailySales": [{ "date": "2026-11-02", "orders": 1, "revenuePence": 2500 }],
  "topProducts": [
    { "productId": "…", "name": "Desk Lamp", "unitsSold": 4, "revenuePence": 4000 }
  ]
}
```

- `CANCELLED` and unpaid (`AWAITING_PAYMENT`) card orders are excluded from
  `totalOrders`, revenue, `unitsSold`, `dailySales` and `topProducts`, but are
  counted in `ordersByStatus`.
- `ordersByStatus` only lists statuses that have orders, in lifecycle order.
- `dailySales` has one row per UTC day that has orders, ascending by date.
- `topProducts` is the top 10 by `revenuePence`, highest first.
- `averageOrderValuePence` is `0` when there are no orders; otherwise it is
  rounded to whole pence.
- Figures are computed in the database (`groupBy` and SQL aggregation), not by
  loading orders into memory. `order` has indexes on `(createdAt, id)` and
  `(order_status, createdAt)` to support these queries.

### Authentication and authorization

Set `JWT_SECRET` in the server environment before starting the application.
Use a cryptographically random secret of at least 32 bytes, for example generated
with `openssl rand -hex 32`. Keep it private, out of source control, and stable
across server instances. Missing or short secrets prevent startup. Rotating the
secret invalidates existing tokens. Use HTTPS outside local development.

`POST /api/auth/login` with JSON email and password returns:

```json
{
  "userId": "d397293a-53f9-4c51-aa7a-91f69eb53a75",
  "firstName": "Ada",
  "lastName": "Lovelace",
  "email": "admin@example.com",
  "role": "ADMIN",
  "token": "<signed-jwt>"
}
```

The frontend must send `Authorization: Bearer <token>` on each customer/admin
request. Tokens expire after one hour; log in again to obtain a new token.
They contain the user's identity, not an authoritative role. The server verifies
the signature, algorithm, issuer, audience and expiry, then reads the current
database role on every protected request. Role changes take effect immediately.
Client-supplied role headers or request fields do not grant access.

- Missing, invalid or expired token, or deleted user: `401` with
  `{ "message": "Authentication required." }`.
- Authenticated user whose role is not permitted (including missing/unsupported
  roles): `403` with `{ "message": "Access denied. ... privileges required." }`.
- Database unavailable: logged `503`; other unexpected failures: logged `500`.

Denied access attempts are logged without credentials or tokens. Health, login,
and registration remain public. Invalid login credentials still return `401`.

`GET /api/customers` accepts optional query parameters:

| Parameter  | Description                                                                 | Default  |
| ---------- | --------------------------------------------------------------------------- | -------- |
| `search`   | Case-insensitive name search; every word must match a first or last name    | none     |
| `email`    | Case-insensitive partial email match                                        | none     |
| `sort`     | `nameAsc`, `nameDesc`, `newest` or `oldest`                                 | `newest` |
| `page`     | Positive whole number                                                       | `1`      |
| `pageSize` | Whole number from 1 to 100                                                  | `10`     |

```json
{
  "customers": [
    {
      "id": "d397293a-53f9-4c51-aa7a-91f69eb53a75",
      "firstName": "John",
      "lastName": "Smith",
      "email": "john@email.com",
      "registrationDate": "2026-10-20"
    }
  ],
  "page": 1,
  "pageSize": 10,
  "total": 1,
  "totalPages": 1
}
```

No matches returns an empty `customers` array. `GET /api/customers/{id}`
returns `{ "customer": { ... } }` in the same shape. Errors: `400` for invalid
query parameters, `404` for an unknown customer ID, `503` (logged) when the
database is unreachable, and `500` (logged) for other failures. `id` is the
existing UUID and `registrationDate` is the UTC date of the user's `createdAt`.

## Customer profiles

The authenticated `GET /api/profile` returns `id`, `username`, `firstName`,
`lastName`, `email`, `addressLine1`, `addressLine2`, `town`, `postcode`, `phoneNumber` and
`hasPhoto`. Identity comes only from the verified backend login token.

`PATCH /api/profile` accepts any subset of the editable fields. Names are trimmed,
nonempty and at most 100 characters. Optional username (30 characters), address
lines (200 each), town/city (`town`, 60), postcode (20), and phone number (30) accept null or blank strings
to clear them; omitted values remain unchanged. Phone numbers are strings and
allow digits, spaces, a leading plus, brackets, dots and hyphens.
Usernames are unique and case-sensitive, for display only. Login remains email
and password. Email is returned read-only: attempts to update it through this API
are rejected, as are unknown fields such as roles, passwords and user IDs.

The `add_profile_town` migration adds a nullable `User.town` column without
changing existing accounts or orders. Existing profiles return `town: null`
until a town/city is saved. The frontend can fill checkout's editable town/city
from this profile value. Checkout still submits ordinary customer and address
details to `POST /api/orders`: choosing or editing saved details does not update
the profile. Order addresses remain snapshots, independent of later profile
changes. No additional checkout endpoint or details-source flag is required.

`PUT /api/profile/photo` accepts raw JPG, PNG or WebP bytes up to 20 MiB and
16 megapixels. The server decodes the image, corrects orientation, strips metadata
and stores a WebP thumbnail no larger than 512 by 512. `GET /api/profile/photo`
returns the current user's picture (`404` if absent); `DELETE /api/profile/photo`
removes it. All profile responses use `Cache-Control: no-store`.

Validation errors return `400`, username conflicts `409`, oversized uploads `413`,
unsupported upload content types `415`, and rejected authentication `401`.
Run `npm run db:deploy` and `npm run db:generate` for the additional nullable contact
columns. Existing accounts are preserved; their unset contact fields start null.

## Support Tickets

Apply the migrations and regenerate the Prisma client before running the API:

```sh
npm run db:deploy
npm run db:generate
```

Identity comes only from the verified `Authorization: Bearer <jwt>` token;
client-supplied ownership, status, timestamps and other extra fields are ignored.

### Customer endpoints (roles `CUSTOMER` and `ADMIN`)

Admins can also create tickets; like customers, they only see their own tickets here.

| Method | Path | Success |
| --- | --- | --- |
| `POST` | `/api/support/tickets` | `201`, `{ "ticket": { ... } }`, plus `Location` header |
| `GET` | `/api/support/tickets` | `200`, `{ "tickets": [ ... ] }`, newest first |
| `GET` | `/api/support/tickets/:id` | `200`, `{ "ticket": { ... } }` |
| `GET` | `/api/support/tickets/:id/comments` | `200`, `{ "comments": [ ... ] }`, oldest first |
| `POST` | `/api/support/tickets/:id/comments` | `201`, `{ "comment": { ... } }` |

### Admin endpoints (role `ADMIN`)

| Method | Path | Success |
| --- | --- | --- |
| `GET` | `/api/admin/support/tickets` | `200`, `{ "tickets": [ ... ] }`, newest first |
| `GET` | `/api/admin/support/tickets/:id` | `200`, `{ "ticket": { ... } }` |
| `PATCH` | `/api/admin/support/tickets/:id/status` | `200`, `{ "ticket": { ... } }`; body `{ "status": "OPEN" \| "IN_PROGRESS" \| "RESOLVED" \| "CLOSED" }` |
| `GET` | `/api/admin/support/tickets/:id/comments` | `200`, `{ "comments": [ ... ] }` on any ticket |
| `POST` | `/api/admin/support/tickets/:id/comments` | `201`, `{ "comment": { ... } }` on any ticket |

Admin tickets also include `customer` (`id`, `firstName`, `lastName`, `email`)
and the flat `customerId`, `customerName` and `customerEmail` fields.

Create a ticket with `Content-Type: application/json`:

```json
{
  "category": "DELIVERY_ISSUE",
  "subject": "Missing parcel",
  "description": "My parcel has not arrived."
}
```

- `category`: `ACCOUNT_ISSUE`, `ORDER_ISSUE`, `DELIVERY_ISSUE`, `RETURNS_REFUNDS`,
  `PRODUCT_ENQUIRY` or `OTHER`.
- `subject`: trimmed, 1-150 characters. `description`: trimmed, 1-2000 characters.
- New tickets have status `OPEN`. Ticket IDs are short and sequential
  (`T-1001`, `T-1002`, ...), generated by the database, and must match
  `^[A-Za-z0-9-]{1,64}$`.

```json
{
  "ticket": {
    "id": "T-1001",
    "subject": "Missing parcel",
    "category": "DELIVERY_ISSUE",
    "description": "My parcel has not arrived.",
    "status": "OPEN",
    "createdAt": "2026-10-27T10:00:00.000Z",
    "updatedAt": "2026-10-27T11:00:00.000Z"
  }
}
```

### Comments

`POST` takes `{ "body": "..." }` (trimmed, 1-2000 characters, plain text). The author
and role come from the token and the database, never the request body. Comments
return:

```json
{
  "comment": {
    "id": "2ce12fa1-7741-4d0b-a97e-75802d936d13",
    "body": "We have refunded your order.",
    "createdAt": "2026-10-27T15:00:00.000Z",
    "authorName": "Grace Hopper",
    "authorRole": "ADMIN"
  }
}
```

Posting to a `CLOSED` ticket returns `409` with `"This ticket is closed."`; the
check and insert run in one transaction, so a concurrent close cannot be bypassed.
Ticket and comment `GET`s send `Cache-Control: no-store` because the frontend
polls them. Inserting a comment advances the ticket's `updatedAt` via a database
trigger; comments are indexed by ticket and creation time.

Errors use the `{ "message": "..." }` format:

- `400`: invalid/missing fields (including empty or over-long comments), malformed JSON or invalid ticket ID; field
  validation includes an `errors` array containing `field` and `message`.
- `401`: missing, invalid or expired token, or deleted account.
- `403`: unsupported role, or a customer calling an admin endpoint.
- `404`: ticket does not exist, or (customer endpoints) belongs to another customer.
- `409`: comment on a closed ticket.
- `413`: body exceeds 16 KB; `415`: body is not JSON.
- `503`: database unavailable; `500`: unexpected failure, without internal details.

Run the ticket API tests with:

```sh
node --import tsx --test tests/supportTickets.test.ts
```

These tests use signed tokens and mocked Prisma queries, so they don't need
PostgreSQL. They also run through `npm test`.

## Linting

Biome checks code formatting, recommended lint rules, and import ordering. The
shared style is two-space indentation, single quotes in JavaScript/TypeScript,
and semicolons only where needed.

Use Node.js 22 (see [.nvmrc](.nvmrc)), then install dependencies:

```sh
npm ci
npm run db:generate
```

Set `DATABASE_URL` in your local `.env` before generating the Prisma client.
The `src/generated/` directory is ignored by Git; generate it after installation
and whenever the Prisma schema changes. CI generates the client before building
using a placeholder database URL; generation does not connect to PostgreSQL.

Installation runs `prepare` to configure Husky's Git hooks. If dependencies are
already installed, run `npm run prepare` once to activate the hooks.

```sh
npm run lint      # Check without changing files; warnings and errors fail
npm run lint:fix  # Apply safe fixes, then report any remaining issues
```

Review automatic changes and fix remaining issues manually. Unsafe fixes are
not enabled.

The [pre-push hook](.husky/pre-push) runs `npm run lint` on the whole project
before every push and blocks the push if it fails. It does not modify files.
The existing [CI workflow](.github/workflows/ci.yml) also runs the same command.
Local hooks can be bypassed, so require a passing CI check in GitHub branch
protection for server-side enforcement.

## Continuous integration

The [CI workflow](.github/workflows/ci.yml) runs `npm ci`, generates the Prisma
client, then runs `npm run build`, `npm run lint`, and `npm test` on pull
requests opened, updated, or reopened against any branch, and on pushes to
`main` or `master` (including merges).
It uses the Node.js version from [.nvmrc](.nvmrc). Any failed command fails the
job; failures are not ignored.

The generated Prisma client is Git-ignored, so CI runs `npm run db:generate`
before building. This step supplies a placeholder `DATABASE_URL` because
[prisma.config.ts](prisma.config.ts) requires it when loading the config.
Client generation does not connect to a database or apply migrations, so this
step needs neither a running PostgreSQL server nor database secrets.

`npm test` runs every `tests/**/*.test.ts` file with the Node.js test runner.
Product and basket API tests start a temporary HTTP server with a mocked
database; none of these tests connect to PostgreSQL.

Run `npm run test:customers:unit` for isolated customer validation and service
tests in [customers.test.ts](tests/customers.test.ts). These call public functions
directly with a mocked Prisma client, without Express, HTTP requests or JWTs.
Password hashing checks use the real Argon2 library.

Admin account unit tests are grouped by behavior under [tests/admin](tests/admin):
[profile tests](tests/admin/profile.test.ts) and
[password tests](tests/admin/password.test.ts). Run `npm run test:admin:unit`
to test public admin validation and service functions with mocked database calls,
without starting a server. These also run through `npm test`.

Authorization middleware unit tests in
[authorization.test.ts](tests/authorization.test.ts) call the middleware directly
with mocked requests, responses and database calls. They run through `npm test`
without starting a server. They cover token and role checks, not route wiring
or end-to-end login flows.

## Basket API (KAN-28)

Prices and names come from the `Product` table, never from the client. Product
prices are stored in pounds and converted to whole pence (rounded) for basket
responses. Seed the catalogue after migrating:

```sh
npm run db:deploy
npm run db:seed   # idempotent; safe to run repeatedly
```

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| `POST` | `/api/baskets` | none | `201` empty basket |
| `GET` | `/api/baskets/:basketId` | none | `200` basket |
| `POST` | `/api/baskets/:basketId/items` | `{ "productId": "<product id>" }` | `201` new line, `200` quantity +1 |
| `PATCH` | `/api/baskets/:basketId/items/:productId` | `{ "quantity": 3 }` or `{ "change": -1 }` | `200` basket |
| `DELETE` | `/api/baskets/:basketId/items/:productId` | none | `204` |

Every basket response has this shape (`items[].id` is the product id, matching
the frontend's `BasketLine`; all money is whole pence):

```json
{
  "id": "6f1c2f0e-6a8e-4c43-9a51-3f3c9b8f4b11",
  "items": [
    { "id": "99a89432-b64d-4c54-b6af-71591fdb0a01", "name": "Swaggy Jeans", "unitPricePence": 2499, "quantity": 2, "lineTotalPence": 4998 }
  ],
  "itemCount": 2,
  "totalPence": 4998,
  "maxQuantity": 99
}
```

Business rules: items are added with quantity 1, adding again increases the
quantity by 1, and quantities must be whole numbers from 1 to 99. A `change`
(as sent by the frontend's +/− buttons) is applied atomically and clamped to
1–99, so rapid clicks are never lost. Lines are returned in the order they were
first added.

| Status | When |
| --- | --- |
| `400` | Invalid basket id, quantity or change, or an unknown product: `{ message, errors: [{ field, message }] }` |
| `404` | Basket, or basket line, not found |
| `409` | Adding a product already at the maximum quantity of 99 |
| `415` | `POST`/`PATCH` body is not `application/json` |

If a stored basket id returns `404`, the frontend should create a new basket.

## Checkout API

Customers pay for orders from the credit balance on their account or, when
Stripe is configured, by card on Stripe's hosted Checkout page (see
[Card payments with Stripe](#card-payments-with-stripe)). Every account starts
with £500.00 (`User.creditBalancePence`, default `50000`), and the database will
not let a balance go below zero. Apply the migrations with `npm run db:deploy`
(or `npm run db:migrate` locally).

| Method | Path | Login | Success |
| --- | --- | --- | --- |
| `GET` | `/api/delivery-options` | no | `200`, `{ "deliveryOptions": [...] }` |
| `GET` | `/api/payment-methods` | no | `200`, `{ "paymentMethods": ["credit", "card"] }` (`["credit"]` without Stripe) |
| `GET` | `/api/account` | yes | `200`, `{ "account": { firstName, lastName, email, creditBalancePence } }` |
| `POST` | `/api/orders/discount` | customer | `200`, `{ "itemsTotalPence": 4998, "deliveryPricePence": 499, "discountPence": 1250, "totalPence": 4247 }` |
| `POST` | `/api/orders` | yes | `201`, `{ "order": { ... }, "creditBalancePence": 45101 }`, plus `Location` header; card orders also have `checkoutUrl` |
| `GET` | `/api/orders/:orderId` | yes | `200`, same shape as `POST` (without `checkoutUrl`), for the customer's own order only |
| `POST` | `/api/orders/:orderId/payment/refresh` | yes | `200`, the order after asking Stripe whether an unpaid card order has been paid |
| `POST` | `/api/orders/:orderId/payment/cancel` | yes | `200`, the order after closing its unpaid Stripe Checkout Session and releasing its stock |
| `POST` | `/api/payments/stripe/webhook` | Stripe signature | `200`, `{ "received": true }` |

"Login" means `Authorization: Bearer <token>` from `POST /api/auth/login`.
The customer always comes from the token, never from the body. Only customers
can preview or apply a wheel code.
Responses from these endpoints, except the delivery and payment options, are
sent with `Cache-Control: no-store`. Every order response includes
`paymentMethod` (`credit` or `card`).

Delivery options and their prices are fixed by the backend
([src/models/order_model.ts](src/models/order_model.ts)):

| `id` | Name | Description | Price |
| --- | --- | --- | --- |
| `standard` | Standard delivery | 3–5 working days | £0.00 |
| `express` | Express delivery | 1–2 working days | £4.99 |
| `collection-1` | Collection point | 0.5 miles away | £0.00 |
| `collection-2` | Collection point | 1.2 miles away | £0.00 |
| `collection-3` | Collection point | 2.4 miles away | £0.00 |

`POST /api/orders` body (unknown fields are rejected):

```json
{
  "items": [{ "productId": "99a89432-b64d-4c54-b6af-71591fdb0a22", "quantity": 2 }],
  "customer": { "firstName": "Sam", "lastName": "Jones", "email": "sam@example.com", "phone": "07700 900123" },
  "address": { "line1": "1 High Street", "line2": "", "town": "Belfast", "postcode": "bt11aa" },
  "deliveryOption": "express",
  "paymentMethod": "card"
}
```

`paymentMethod` is optional and defaults to `credit`.

### Spin to win discounts

`GET /api/wheel` checks the customer's reward. `POST /api/wheel/spins` with
`{}` issues a ten-minute code or returns the existing active reward. An
expired code can be replaced only if it is neither reserved nor redeemed.
Apply the `add_wheel_reward` migration before using this feature.

`POST /api/orders/discount` takes just `items`, `deliveryOption` and
`discountCode`. This is a preview: it never reserves stock, charges credit
or spends the reward. The backend checks the current customer's code and
product prices. Percentage savings (10, 15, 20, 25 or 30%) are rounded once
to the nearest penny on the items subtotal. Free delivery removes the express
fee; using it on standard delivery or collection returns `409` with reason
`DELIVERY_ALREADY_FREE`. Expired, reserved, redeemed and non-matching codes
return `409` with reason `DISCOUNT_UNAVAILABLE`.

For a discounted `POST /api/orders`, include `discountCode` and the preview's
`totalPence` as `confirmedTotalPence`. The latter is a check, not a price:
the transaction recalculates the total and rejects a mismatch. Discounted
responses include `discountPence`, the difference between the original item
and delivery prices and the stored net total. The code is not in the receipt.

### Placing an order

Phone numbers must be UK numbers made of digits, with only spaces, `+`,
brackets, dots and dashes allowed between them. They are stored in national
form, so `+44 (0)7700 900-123` is stored as `07700900123`. Postcodes are stored
in the standard form, for example `BT1 1AA`. In a single transaction the order service:

1. Reads each product's price and stock from the database.
2. Reduces each product's stock with a guarded update (`stock >= quantity`), in
   product id order, so two orders can never sell the same last item.
3. For credit, charges items plus delivery less any discount to the customer's
   credit with a guarded update (`creditBalancePence >= total`). Card orders
   leave the credit unchanged.
4. Saves the order (status `PENDING` for credit, `AWAITING_PAYMENT` for card),
   its contact, address and delivery details, and each original unit price.
5. If a code was supplied, reserves it against this order only if still
   available and unexpired. Credit orders redeem it in the same transaction.
   A redeemed account cannot spin again.

If any step fails, nothing is saved and no stock or credit changes. The order
total is worked out in whole pence and stored in pounds in `order_total`.

| Status | When |
| --- | --- |
| `400` | Invalid details, duplicate products or an unknown delivery option: `{ message, errors: [{ field, message }] }` |
| `401` | Missing or invalid login token |
| `404` | A product, or the order, does not exist (other customers' orders also return `404`) |
| `409` | Not enough stock or credit, unavailable card payments or code, already-free delivery, or a changed confirmed total |
| `415` | `POST` body is not `application/json` |
| `503` | The database was unavailable, or a transaction conflict means the customer should try again |

### Card payments with Stripe

Card payments use [Stripe Checkout](https://docs.stripe.com/payments/checkout)
in `payment` mode, so card details only ever go to Stripe. They are switched on
by setting `STRIPE_SECRET_KEY`; without it only credit is offered.

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Secret key from the Stripe Dashboard (use the sandbox `sk_test_...` key for development). Never commit it. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret (`whsec_...`) for the webhook endpoint. Without it, webhooks are rejected and orders are only updated when the customer returns from Stripe. |
| `STOREFRONT_ORIGIN` | The frontend's public origin, for example `http://localhost:3000`. Required with `STRIPE_SECRET_KEY`; Stripe returns customers to `/checkout/payment/complete` or `/checkout/payment/cancelled` there. |

How a card order works:

1. `POST /api/orders` with `"paymentMethod": "card"` reserves the stock, saves
   the order as `AWAITING_PAYMENT` and creates a Checkout Session (prices from
   the database, in GBP, paid delivery as its own line, expiring after 35 minutes).
   Stripe lines include percentage savings and omit waived delivery. Their
   sum must equal the saved order total.
   The response's `checkoutUrl` is the Stripe page to send the customer to. If
   the session cannot be created, the order is cancelled, its stock released
   and `409` returned.
2. When Stripe reports the session paid (`checkout.session.completed` or
   `checkout.session.async_payment_succeeded`), the order moves to `PENDING`
   and any reserved reward is redeemed, even after its ten-minute deadline.
3. When the session expires (`checkout.session.expired`), payment fails
   (`checkout.session.async_payment_failed`) or the customer cancels, the order
   moves to `CANCELLED` and its stock and reward are released together.
   The original code expiry stays unchanged.

Placing any new order first cancels the customer's earlier unpaid card
checkouts (for example after they went back from Stripe), so stock is never held
twice for one customer.

Every step is guarded on `AWAITING_PAYMENT`, so repeated webhooks and the
return-page refresh never apply twice. If a session is paid after its order was
cancelled, a `paid_order_was_cancelled` error is logged so the payment can be
refunded in the Stripe Dashboard.

To try it locally with a Stripe sandbox:

1. In the Stripe Dashboard, open your sandbox, then **Developers → API keys**
   and copy the **Secret key** into `.env` as `STRIPE_SECRET_KEY`. Set
   `STOREFRONT_ORIGIN=http://localhost:3000`.
2. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli) (for example
   `brew install stripe/stripe-cli/stripe`), run `stripe login`, then forward
   events to the backend:

   ```sh
   stripe listen --forward-to localhost:3001/api/payments/stripe/webhook \
     --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired
   ```

   Put the `whsec_...` secret it prints into `.env` as `STRIPE_WEBHOOK_SECRET`
   and restart the backend.
3. Pay with the [test card](https://docs.stripe.com/testing) `4242 4242 4242 4242`,
   any future expiry date and any CVC.

In a deployed environment, add a webhook endpoint in the Stripe Dashboard
(**Developers → Webhooks**) for the four events above, pointing at
`https://<frontend>/api/payments/stripe/webhook` (the frontend proxies `/api`
here unchanged), and use its signing secret.

The CI `terraform` job deploys these from the `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SECRET` GitHub Actions secrets, stored as Container App secrets
on the backend. `STOREFRONT_ORIGIN` is set to the `FRONTEND_ORIGIN` value. If
`STRIPE_SECRET_KEY` is empty, card payments stay switched off. The
`whsec_...` secret printed by `stripe listen` only works locally; the deployed
backend needs the signing secret of the Dashboard webhook endpoint.

### Block merges when CI fails

A workflow file alone does not block merges. A repository administrator must
configure GitHub after pushing this workflow and letting it run at least once:

1. Open **Settings > Branches > Add branch protection rule**.
2. Set the branch name pattern to `main`.
3. Enable **Require a pull request before merging**.
4. Enable **Require status checks to pass before merging** and select
   **Build, lint and test** from GitHub Actions.
5. Enable **Require branches to be up to date before merging**.
6. Enable **Do not allow bypassing the above settings** so administrators cannot
   bypass failed checks, then save.
7. Repeat for `master` if that branch is used.

These settings are not applied by this local change. Verify enforcement with a
failing pull request: the required check should fail and merging should be
blocked. After fixing the failure and rerunning CI successfully, the check
should pass.

Only the backend workflow is changed here. The frontend repository needs its
own workflow, working build/lint/test scripts, and the same branch protection
settings.

## Applying the same policy to the frontend

Only this backend repository is configured by this change. In the frontend's
Git repository:

1. Install the same versions:
   `npm install --save-dev --save-exact @biomejs/biome@2.5.15 husky@9.1.7`.
2. Copy [biome.json](biome.json) to the frontend root. Keep the same rules and
   style settings; add any generated frontend output directories to
   `files.includes` exclusions if they are not already Git-ignored.
3. Add the same `lint`, `lint:fix`, and `prepare` scripts from
   [package.json](package.json), preserving any existing prepare tasks.
4. Copy [.husky/pre-push](.husky/pre-push) and run `npm run prepare`.
5. Run `npm run lint:fix`, review the changes, then run `npm run lint`.
6. Run `npm ci` and `npm run lint` in frontend CI as well, and commit the
   configuration, hook, and updated package manifest and lockfile.

References: [Biome CLI](https://biomejs.dev/reference/cli/) and
[Husky](https://typicode.github.io/husky/).
