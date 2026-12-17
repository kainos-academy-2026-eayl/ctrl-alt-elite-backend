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
entra_staff_enabled = true
entra_tenant_id     = "f2ec3ef9-cca6-46ec-be61-845d74fcae94"
entra_client_id     = "ac0ca2f3-9790-4459-b61a-a3b2f0703d61" # ctrl-alt-elite-staff-prod

tags = {
  project = "ctrl-alt-elite"
}
