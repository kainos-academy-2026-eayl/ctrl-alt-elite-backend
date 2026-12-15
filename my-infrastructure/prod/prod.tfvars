resource_group_name            = "rg-ctrl-alt-elite-tf-prod"
container_app_environment_name = "cae-ctrl-alt-elite-prod"
location                       = "uksouth"
environment                    = "prod"
owner                          = "caolan"
key_vault_name                 = "CtrlVaultElite-Prod"
acr_login_server               = "acraiacademy26.azurecr.io"

# Entra staff sign-in. Before setting entra_staff_enabled = true: register the
# prod Entra app with redirect URI
# https://ctrl-alt-elite-frontend-prod.<environment domain>/auth/microsoft/callback,
# store its client secret in the Key Vault as entra-client-secret, and link
# staff accounts in the prod database.
entra_staff_enabled = false
entra_tenant_id     = ""
entra_client_id     = ""

tags = {
  project = "ctrl-alt-elite"
}
