# Isolated private PostgreSQL test environment

This separate Terraform root prepares a new resource group, virtual network,
Container Apps environment, and private PostgreSQL 17 Flexible Server. It does
not change the existing development or production infrastructure. Its state key
is separate from both existing environments.

The database has no public network access, uses 32 GiB of storage, and retains
automated backups for seven days. The default B1ms SKU is an estimate, not an
availability or price guarantee. Confirm the region, subscription capacity,
all networking, DNS, monitoring and database costs before requesting approval
to deploy. The server is single-instance; this is not a production HA design.

On 11 December 2026, Azure's UK South capability query listed PostgreSQL 17
and B1ms. This does not guarantee capacity or quota at deployment time. Public
GBP retail rates at that date give approximately £14.21/month for 730 hours
of B1ms compute, 32 GiB of storage, and one private DNS zone. This is not a
total quote: backup overages, DNS queries, Key Vault operations, logs, network
traffic, running apps, tax, and subscription-specific pricing are excluded.
Use the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/)
and confirm the complete estimate before deployment.

The backend is disabled by default; this configuration does not deploy a
frontend, configure credentials, copy data, or switch traffic. Microsoft staff
sign-in is not configured in this environment.

## Connection and migration sequence

After costs and deployment are approved, provision the network and database
first with `enable_backend = false`. An authorised operator must then:

1. Establish an approved private-network path for administration and migration.
   The existing environment is not connected to this new virtual network.
2. Back up the current test database before replacing anything. Restore a copy
   into the new database and verify the data and schema; keep the original
   unchanged until the restore, application checks, and rollback plan are agreed.
   If the data is not needed, explicitly agree to start with an empty database.
3. Run and verify the appropriate Prisma migrations against the restored or
   empty database. Use a migration identity with the required schema permissions;
   create a separate least-privilege runtime database user.
4. In the dedicated test Key Vault, create `database-url` and `jwt-secret`
   secrets using an approved secure method. The connection must use the private
   PostgreSQL hostname and TLS certificate verification (`sslmode=verify-full`).
   Do not use the database administrator account as the runtime user or put
   secrets in Terraform variables, state, source control, or command history.
5. Grant the operator permission to manage test-vault secrets as needed. Enable
   the backend only after the secrets, registry access, image, and frontend
   origin are ready. The backend identity receives access to this test vault and
   pull access to the supplied registry. Role assignments can take time to
   propagate. The backend has internal-only ingress and is reachable only from
   the same Container Apps environment. Deploy the frontend in that environment;
   do not rely on VNet connectivity or peering alone for cross-environment access.
6. Verify private DNS, TLS, migrations, data, and application behaviour. Test
   restoring a backup and document rollback before considering any cutover.

Automatic database migration and seeding are disabled on the isolated backend.
In particular, the existing test startup seed can overwrite product fields on
restart and must not run against migrated data. Separate approval is required
for deploying, changing traffic, or migrating data.

Provide a new resource group name and globally unique `name_prefix`. Supply
`postgres_admin_password` securely at both plan and apply; it is an ephemeral
input to the provider's write-only field and must not be put in a tfvars file,
source control, command history, or logs. Increment
`postgres_admin_password_version` when rotating it. Protect Terraform state
and access to it even though this input is write-only.

Validate without accessing Azure:

```sh
terraform init -backend=false
terraform validate
terraform test
```

Do not run `terraform apply`, replace the existing environment, or migrate data
until the plan, costs and rollout have been explicitly approved.
