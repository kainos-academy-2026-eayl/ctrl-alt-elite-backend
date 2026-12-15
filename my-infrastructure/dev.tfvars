# Values for the dev environment.
# Use with: terraform plan -var-file=dev.tfvars
resource_group_name            = "rg-ctrl-alt-elite-tf-dev"
container_app_environment_name = "cae-ctrl-alt-elite-dev"
location                       = "uksouth"
environment                    = "dev"
owner                          = "caolan"

acr_login_server = "acraiacademy26.azurecr.io"
# In CI, backend_image and frontend_image are set to the ACR latest digests
# (TF_VAR_*). Values here would override them.

# Shared Flexible Server (my-infrastructure/shared-database). The
# ctrl_alt_elite_dev role password comes from the DATABASE_PASSWORD GitHub secret.
database_host = "psql-ctrl-alt-elite.postgres.database.azure.com"

# Turns on GET /api/test-error (always 500) for testing Grafana and the 5xx alert.
enable_test_errors = true

tags = {
  project = "ctrl-alt-elite"
}

# Entra staff sign-in stays off until staff accounts are linked. CI reads the
# ENTRA_STAFF_ENABLED, ENTRA_TENANT_ID and ENTRA_CLIENT_ID repository variables
# and the ENTRA_CLIENT_SECRET secret. The redirect URI registered on the Entra
# app must be https://<frontend app FQDN>/auth/microsoft/callback.

# alert_email_address comes from the ALERT_EMAIL_ADDRESS GitHub secret (TF_VAR_alert_email_address).
