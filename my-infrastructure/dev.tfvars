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

# alert_email_address comes from the ALERT_EMAIL_ADDRESS GitHub secret (TF_VAR_alert_email_address).
