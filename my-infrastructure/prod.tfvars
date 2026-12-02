resource_group_name            = "rg-ctrl-alt-elite-tf-prod"
container_app_environment_name = "cae-ctrl-alt-elite-prod"
location                       = "uksouth"
environment                    = "prod"
owner                          = "caolan"

acr_login_server = "acraiacademy26.azurecr.io"
database_image   = "postgres:17-alpine"

frontend_app_name       = "ctrl-alt-elite-frontend-prod"
backend_app_name        = "ctrl-alt-elite-backend-prod"
key_vault_name          = "CtrlVaultElite-Prod"
enable_practice_storage = false

tags = {
  project = "ctrl-alt-elite"
}
