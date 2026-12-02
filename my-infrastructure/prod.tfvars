# Values for the prod environment.
# Use with:
#   terraform init -reconfigure -backend-config=prod.backend.hcl
#   terraform plan -var-file=prod.tfvars
resource_group_name            = "rg-ctrl-alt-elite-tf-prod"
container_app_environment_name = "cae-ctrl-alt-elite-prod"
location                       = "uksouth"
environment                    = "prod"
owner                          = "caolan"

acr_login_server = "acraiacademy26.azurecr.io"
# backend_image and frontend_image are supplied by the pipeline (TF_VAR_*).
database_image = "postgres:17-alpine"

frontend_app_name       = "ctrl-alt-elite-frontend-prod"
backend_app_name        = "ctrl-alt-elite-backend-prod"
key_vault_name          = "CtrlVaultElite-Prod"
enable_practice_storage = false

tags = {
  project = "ctrl-alt-elite"
}

# alert_email_address comes from the ALERT_EMAIL_ADDRESS GitHub secret (TF_VAR_alert_email_address).
