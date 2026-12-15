# -----------------------------------------------------------------------------
# Locals = values computed inside this config (not supplied by the user).
# Use them to avoid repeating the same expression in multiple places.
# -----------------------------------------------------------------------------

resource "azurerm_container_app" "frontend" {
  name                         = local.frontend_app_name
  resource_group_name          = module.resource_group.resource_group_name
  container_app_environment_id = module.container_app_environment.container_app_environment_id
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  registry {
    server   = var.acr_login_server
    identity = azurerm_user_assigned_identity.app.id
  }

  secret {
    name  = "jwt-secret"
    value = var.jwt_secret
  }

  dynamic "secret" {
    for_each = var.entra_staff_enabled ? ["entra-client-secret"] : []
    content {
      name  = secret.value
      value = var.entra_client_secret
    }
  }

  template {
    min_replicas = 1
    max_replicas = 1

    container {
      name   = "frontend"
      image  = var.frontend_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "PORT"
        value = "3000"
      }

      env {
        name  = "TRUST_PROXY"
        value = "true"
      }

      env {
        name = "BACKEND_ORIGIN"
        # Built from the environment's stable default_domain rather than
        # azurerm_container_app.backend.latest_revision_fqdn, which embeds an
        # auto-generated revision suffix that changes on every backend
        # redeploy and causes "provider produced inconsistent final plan"
        # errors during apply.
        value = "https://${azurerm_container_app.backend.name}.internal.${module.container_app_environment.container_app_environment_default_domain}"
      }

      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
      }

      env {
        name  = "ENTRA_STAFF_ENABLED"
        value = tostring(var.entra_staff_enabled)
      }

      dynamic "env" {
        for_each = local.entra_env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.entra_staff_enabled ? ["entra-client-secret"] : []
        content {
          name        = "ENTRA_CLIENT_SECRET"
          secret_name = env.value
        }
      }

      dynamic "env" {
        for_each = var.entra_staff_enabled ? [local.entra_redirect_uri] : []
        content {
          name  = "ENTRA_REDIRECT_URI"
          value = env.value
        }
      }
    }
  }

  ingress {
    external_enabled           = true
    allow_insecure_connections = false
    target_port                = 3000

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  tags = local.common_tags
}


resource "azurerm_container_app" "backend" {
  name                         = "ctrl-alt-elite-backend-cae"
  resource_group_name          = module.resource_group.resource_group_name
  container_app_environment_id = module.container_app_environment.container_app_environment_id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  registry {
    server   = var.acr_login_server
    identity = azurerm_user_assigned_identity.app.id
  }

  secret {
    name  = "jwt-secret"
    value = var.jwt_secret
  }

  secret {
    name = "database-url"
    value = join("", [
      "postgresql://ctrl_alt_elite_dev:",
      local.database_password_uri_encoded,
      "@", var.database_host, ":5432/ctrl_alt_elite_dev?sslmode=require",
    ])
  }

  dynamic "secret" {
    for_each = local.stripe_secrets
    content {
      name  = secret.key
      value = secret.value
    }
  }

  template {
    min_replicas = 1
    max_replicas = 1

    container {
      name   = "backend"
      image  = var.backend_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "PORT"
        value = "3001"
      }

      # The database persists, so only add missing catalogue rows; a full
      # seed would revert admin edits to seeded products on every restart.
      env {
        name  = "TRUST_PROXY"
        value = "true"
      }

      env {
        name  = "INITIALIZE_DATABASE"
        value = "false"
      }

      env {
        name  = "INITIALIZE_CATALOGUE_ONLY"
        value = "true"
      }

      env {
        name  = "FRONTEND_ORIGIN"
        value = var.frontend_origin
      }

      env {
        name  = "ENABLE_TEST_ERRORS"
        value = tostring(var.enable_test_errors)
      }

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }

      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
      }

      env {
        name  = "ENTRA_STAFF_ENABLED"
        value = tostring(var.entra_staff_enabled)
      }

      dynamic "env" {
        for_each = local.entra_env
        content {
          name  = env.key
          value = env.value
        }
      }

      # Card payments are only switched on when a Stripe key is supplied.
      dynamic "env" {
        for_each = local.stripe_env
        content {
          name        = env.key
          secret_name = env.value
        }
      }

      dynamic "env" {
        for_each = local.stripe_enabled ? [var.frontend_origin] : []
        content {
          name  = "STOREFRONT_ORIGIN"
          value = env.value
        }
      }
    }
  }

  ingress {
    external_enabled           = false
    allow_insecure_connections = false
    target_port                = 3001

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  tags = local.common_tags
}



locals {
  # for_each keys cannot be sensitive, so only the "is it set?" flags are
  # unwrapped; the secret values themselves stay sensitive.
  stripe_enabled         = nonsensitive(var.stripe_secret_key != "")
  stripe_webhook_enabled = local.stripe_enabled && nonsensitive(var.stripe_webhook_secret != "")

  stripe_secrets = merge(
    local.stripe_enabled ? { "stripe-secret-key" = var.stripe_secret_key } : {},
    local.stripe_webhook_enabled ? { "stripe-webhook-secret" = var.stripe_webhook_secret } : {},
  )

  stripe_env = merge(
    local.stripe_enabled ? { STRIPE_SECRET_KEY = "stripe-secret-key" } : {},
    local.stripe_webhook_enabled ? { STRIPE_WEBHOOK_SECRET = "stripe-webhook-secret" } : {},
  )

  # Both apps need the tenant and client IDs; the IDs are only set when
  # sign-in is enabled so a disabled deployment carries no Entra config.
  entra_env = var.entra_staff_enabled ? {
    ENTRA_TENANT_ID = var.entra_tenant_id
    ENTRA_CLIENT_ID = var.entra_client_id
  } : {}

  frontend_app_name = "ctrl-alt-elite-frontend-cae"

  # Must exactly match the redirect URI registered on the Entra app. Built from
  # the frontend app's own address because var.frontend_origin is not
  # guaranteed to be the public dev URL.
  entra_redirect_uri = "https://${local.frontend_app_name}.${module.container_app_environment.container_app_environment_default_domain}/auth/microsoft/callback"

  database_password_uri_encoded = replace(
    urlencode(var.database_password),
    "+",
    "%20",
  )
  # merge() combines maps left-to-right. Keys in var.tags override the
  # defaults below, so callers can add or replace tags without editing code.
  common_tags = merge(
    {
      Environment = var.environment
      Owner       = var.owner
      managed_by  = "terraform"
    },
    var.tags
  )
}

resource "azurerm_log_analytics_workspace" "this" {
  name                = "log-ctrl-alt-elite-${var.environment}"
  location            = module.resource_group.resource_group_location
  resource_group_name = module.resource_group.resource_group_name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 1
  tags                = local.common_tags
}

module "resource_group" {
  source = "./modules/resource-group"

  resource_group_name = var.resource_group_name
  location            = var.location
  tags                = local.common_tags
}

module "container_app_environment" {
  source = "./modules/container-app-environment"

  container_app_environment_name = var.container_app_environment_name
  resource_group_name            = module.resource_group.resource_group_name
  location                       = module.resource_group.resource_group_location
  tags                           = local.common_tags
  log_analytics_workspace_id     = azurerm_log_analytics_workspace.this.id
}

resource "azurerm_user_assigned_identity" "app" {
  name                = "id-ctrl-alt-elite-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  location            = module.resource_group.resource_group_location
  tags                = local.common_tags
}

resource "azurerm_storage_account" "practice" {
  name                     = "ctrlaltdeletegroup"
  resource_group_name      = module.resource_group.resource_group_name
  location                 = module.resource_group.resource_group_location
  account_tier             = "Standard"
  account_replication_type = "LRS"
  account_kind             = "StorageV2"
  access_tier              = "Hot"

  tags = merge(
    local.common_tags,
    {
      exercise = "part-c-tag-update"
      purpose  = "terraform-practice"
      team     = "ctrl-alt-elite"
    }
  )
}


moved {
  from = azurerm_resource_group.test
  to   = module.resource_group.azurerm_resource_group.test
}

resource "azurerm_key_vault" "example" {
  name                       = "CtrlVaultElite"
  location                   = module.resource_group.resource_group_location
  resource_group_name        = module.resource_group.resource_group_name
  rbac_authorization_enabled = true
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  soft_delete_retention_days = 7
  purge_protection_enabled   = true

  sku_name = "standard"


}
data "azurerm_client_config" "current" {}


