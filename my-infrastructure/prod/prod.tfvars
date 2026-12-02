resource_group_name            = "rg-ctrl-alt-elite-tf-prod"
container_app_environment_name = "cae-ctrl-alt-elite-prod"
location                       = "uksouth"
environment                    = "prod"
owner                          = "caolan"
key_vault_name                 = "CtrlVaultElite-Prod"
acr_login_server               = "acraiacademy26.azurecr.io"

tags = {
  project = "ctrl-alt-elite"
}
