# Shared PostgreSQL server

This Terraform root manages one Azure Database for PostgreSQL Flexible Server
that holds the dev and prod databases for ctrl-alt-elite. It has its own state
key (`backend-shared-database.tfstate`) and is **only applied manually by an
operator**. CI never applies it: the server holds prod data, so it must not
belong to the dev root (applied on every merge) or the prod root.

| Item | Value |
| --- | --- |
| Resource group | `rg-ctrl-alt-elite-tf-shared` |
| Server | `psql-ctrl-alt-elite` (PostgreSQL 17, `B_Standard_B1ms`, 32 GiB) |
| Backups | 7-day point-in-time restore, no geo-redundancy |
| Networking | Public access, "Allow Azure services" firewall rule, TLS required |
| Databases | `ctrl_alt_elite_dev`, `ctrl_alt_elite_prod` |
| App roles | `ctrl_alt_elite_dev`, `ctrl_alt_elite_prod` (created by hand, see below) |

The server admin (`pgadmin`) is for operators only. Each app connects with its
own role, which owns only its own database:

```
postgresql://<role>:<url-encoded-password>@psql-ctrl-alt-elite.postgres.database.azure.com:5432/<db>?sslmode=require
```

`prevent_destroy` on the server and both databases, plus a portal-managed
`CanNotDelete` lock on the server, protect against accidental deletion.

## Trade-offs of sharing one server

- Heavy dev load, server restarts and maintenance windows also affect prod.
- Point-in-time restore restores the **whole server** to a new server.
- "Allow Azure services" admits connections from any Azure IP, including other
  tenants. Protection relies on TLS, strong per-role passwords and the revoked
  `CONNECT` privilege. Never use the admin login in an app.
- **Don't stop the server to save money**: stopping it takes prod down.

## Pre-flight

1. Check B1ms and PostgreSQL 17 are available in UK South:
   `az postgres flexible-server list-skus -l uksouth -o table`.
2. Confirm `psql-ctrl-alt-elite.postgres.database.azure.com` is free; if not,
   change `server_name` in [shared.tfvars](shared.tfvars).
3. The operator needs Contributor on the subscription (or the new resource
   group) and Storage Blob Data Contributor on the `ctrlaltelitestate` state
   container. Contributor cannot create locks, so the lock is added separately
   by an Owner (see below).
4. Generate three strong passwords in a password manager: server admin,
   `ctrl_alt_elite_dev` and `ctrl_alt_elite_prod`. Never commit them.

## Apply

From the backend repository root:

```bash
az login
read -rs TF_VAR_admin_password && export TF_VAR_admin_password
export TF_VAR_alert_email_address='team@example.com'
# Optional operator IPs for psql access:
# export TF_VAR_admin_ip_allowlist='{"caolan-laptop":"203.0.113.10"}'
terraform -chdir=my-infrastructure/shared-database init
terraform -chdir=my-infrastructure/shared-database plan -var-file=shared.tfvars -out=tfplan
terraform -chdir=my-infrastructure/shared-database apply tfplan
```

`admin_password` is write-only and is not stored in state. To rotate it,
export the new value and increment `admin_password_version`.

Then check in the portal: status **Ready**, version 17; *Networking* has public
access on with "Allow public access from any Azure service…" ticked; both
databases exist; *Server parameters* `require_secure_transport` = **ON**.

### Add the delete lock (subscription Owner, one-off)

Locks need Owner or User Access Administrator, so they are not managed here.
Ask an Owner to open the server → *Locks* → **Add**, name
`do-not-delete-shared-postgres`, type **Delete**, note "Holds dev and prod
data". The lock also blocks deleting the server's child resources, so an
Owner must remove it temporarily before removing an `admin_ip_allowlist` entry.

## Create the app roles (one-off)

The azurerm provider can't manage roles inside PostgreSQL. Open the portal →
server → **Connect** → *Open Cloud Shell*, or use `psql` from an IP in
`admin_ip_allowlist`. Connect as `pgadmin` to database `postgres` with
`sslmode=require`, then run:

```sql
-- \password keeps the secrets out of shell history.
CREATE ROLE ctrl_alt_elite_dev  LOGIN CONNECTION LIMIT 20;
\password ctrl_alt_elite_dev
CREATE ROLE ctrl_alt_elite_prod LOGIN CONNECTION LIMIT 20;
\password ctrl_alt_elite_prod

-- PG16+: the creator must be a member to hand over ownership.
GRANT ctrl_alt_elite_dev  TO pgadmin;
GRANT ctrl_alt_elite_prod TO pgadmin;

ALTER DATABASE ctrl_alt_elite_dev  OWNER TO ctrl_alt_elite_dev;
ALTER DATABASE ctrl_alt_elite_prod OWNER TO ctrl_alt_elite_prod;

-- Only the owning role (and the admin) may connect to each database.
REVOKE CONNECT, TEMPORARY ON DATABASE ctrl_alt_elite_dev  FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE ctrl_alt_elite_prod FROM PUBLIC;
```

Azure creates databases with the `public` schema owned by its admin role, not
by the database owner, so Prisma migrations fail with *permission denied for
schema public* until each role owns it. Still as `pgadmin`, run:

```sql
\c ctrl_alt_elite_dev
ALTER SCHEMA public OWNER TO ctrl_alt_elite_dev;
\c ctrl_alt_elite_prod
ALTER SCHEMA public OWNER TO ctrl_alt_elite_prod;
```

Each role can then run `prisma migrate deploy` in its own database.
The connection limit of 20 per role stops one environment starving the other
(B1ms allows about 50 connections).

**Check isolation:** connecting with
`psql "host=psql-ctrl-alt-elite.postgres.database.azure.com dbname=ctrl_alt_elite_prod user=ctrl_alt_elite_dev sslmode=require"`
must fail with *permission denied for database*; the same connection to
`dbname=ctrl_alt_elite_dev` must succeed.

## Prod cutover from the sidecar (one-off)

Merging the prod change does nothing until an operator applies
`my-infrastructure/prod`. Do this in one sitting and **in this order**: once
the Key Vault secret changes, any restart points prod at the new database, and
the apply removes the sidecar together with its data.

1. **Announce a maintenance window** (no promotions or prod changes, and
   expect write errors on the site) for about 15 minutes.
2. **Open the sidecar's shell.** Portal → Container App
   `ctrl-alt-elite-backend-prod` → *Monitoring → Console* → container
   **`database`** → `/bin/sh` (or
   `az containerapp exec -g rg-ctrl-alt-elite-tf-prod -n ctrl-alt-elite-backend-prod --container database --command sh`).
   Don't stop or restart the app: its data is on `EmptyDir` storage.
3. **Block and drain all application writes.** A freeze on promotions does
   not stop customers registering or ordering, and any write made after the
   dump would be lost when the sidecar is removed. Make the database
   read-only and disconnect every session so the app's pool reconnects
   read-only (in-flight transactions are rolled back, not half-committed):

   ```sh
   psql -U ctrl_alt_elite_prod -d postgres -v ON_ERROR_STOP=1 <<'SQL'
   ALTER DATABASE ctrl_alt_elite_prod SET default_transaction_read_only = on;
   SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname = 'ctrl_alt_elite_prod' AND pid <> pg_backend_pid();
   SQL
   psql -U ctrl_alt_elite_prod -d ctrl_alt_elite_prod -c 'SHOW default_transaction_read_only;'
   ```

   The last command must print `on`. Browsing keeps working; registration,
   checkout and admin edits fail until the cutover finishes. Prod has no
   Stripe webhook, so no payment callbacks can be lost. Leave the sidecar
   read-only until it is removed in step 7.
4. **Copy prod data** in the same shell:

   ```sh
   read -s PGPASSWORD; export PGPASSWORD      # ctrl_alt_elite_prod role password on the shared server
   pg_dump -U ctrl_alt_elite_prod -d ctrl_alt_elite_prod --no-owner --no-privileges \
     | psql "host=psql-ctrl-alt-elite.postgres.database.azure.com port=5432 dbname=ctrl_alt_elite_prod user=ctrl_alt_elite_prod sslmode=require" \
            -v ON_ERROR_STOP=1 --single-transaction
   ```

   `pg_dump` uses the local socket without a password. The copy includes
   `_prisma_migrations`, so the next `migrate deploy` does nothing, and the
   objects end up owned by `ctrl_alt_elite_prod`. The read-only setting is a
   database setting, which `pg_dump` does not copy, so the new database stays
   writable.
5. **Verify the copy:** compare `SELECT count(*)` on `"User"`, `"Product"`,
   `"order"`, `order_products` and `"SupportTicket"` in both databases.
6. **Update the Key Vault secret:** `CtrlVaultElite-Prod` → *Secrets* →
   `database-url` → **+ New version**:
   `postgresql://ctrl_alt_elite_prod:<url-encoded-password>@psql-ctrl-alt-elite.postgres.database.azure.com:5432/ctrl_alt_elite_prod?sslmode=require`
7. **Apply prod:**

   ```bash
   terraform -chdir=my-infrastructure/prod plan -var-file=prod.tfvars -out=tfplan
   terraform -chdir=my-infrastructure/prod apply tfplan
   ```

   The plan must show only the `database` container, the `postgres-data`
   volume and the `postgres-password` secret being removed from the backend.
   The new revision reads the new secret version.
8. **Verify:** run
   `scripts/check-release.sh rg-ctrl-alt-elite-tf-prod ctrl-alt-elite-frontend-prod ctrl-alt-elite-backend-prod`,
   log in as an existing user, see their past orders and place a test order
   (proves writes work again), check the backend
   logs for TLS or authentication errors, and check the server's *Metrics*
   show active connections.
9. **Clean up:** end the maintenance window, run a promotion and confirm the data
   survives it, then disable the old `postgres-password` secret in Key Vault.

**Rollback:** before step 7, restore the previous `database-url` secret
version (if changed), then re-enable writes on the sidecar from its shell:

```sh
psql -U ctrl_alt_elite_prod -d postgres <<'SQL'
ALTER DATABASE ctrl_alt_elite_prod RESET default_transaction_read_only;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
 WHERE datname = 'ctrl_alt_elite_prod' AND pid <> pg_backend_pid();
SQL
```

Prod is then back as it was. After step 7, revert the prod change and
re-apply. The sidecar returns empty, so prefer fixing forward.

## Restore

1. Portal → server → *Backup and restore* → **Restore** (point-in-time) to a
   new server.
2. `pg_dump` the affected database from the restored server and load it into
   the live one, or repoint that environment's `DATABASE_URL` at the restored
   server.
3. Delete the restored server once finished. Practise this once after go-live.

## Password rotation

- App roles: `ALTER ROLE … PASSWORD` (or `\password`), then update the GitHub
  `DATABASE_PASSWORD` secret (dev) or a new version of the Key Vault
  `database-url` secret (prod), then roll a new revision.
- Admin: change `TF_VAR_admin_password` and bump `admin_password_version`.

## Migrations now run against persistent data

Dev applies Prisma migrations on every merge and prod on every promotion, so
review migrations for data loss before merging.

## Alerts

[monitoring.tf](monitoring.tf) emails the team when CPU or storage is above
80%, or active connections exceed 40, averaged over 5 minutes.
