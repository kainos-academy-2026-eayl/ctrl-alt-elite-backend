# -----------------------------------------------------------------------------
# Locals = values computed inside this config (not supplied by the user).
# Use them to avoid repeating the same expression in multiple places.
# -----------------------------------------------------------------------------

resource "azurerm_container_app" "frontend" {
  name                         = var.frontend_app_name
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

  template {
    min_replicas = var.frontend_replicas.min
    max_replicas = var.frontend_replicas.max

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
        value = "https://${azurerm_container_app.backend.name}.${module.container_app_environment.container_app_environment_default_domain}"
      }

      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
      }

      dynamic "env" {
        for_each = var.feature_flags
        content {
          name  = env.key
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
  name                         = var.backend_app_name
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
    name  = "database-password"
    value = var.database_password
  }

  secret {
    name = "database-url"
    value = join("", [
      "postgresql://ctrl_alt_elite:",
      local.database_password_uri_encoded,
      "@127.0.0.1:5432/ctrl_alt_elite"
    ])
  }

  template {
    min_replicas = var.backend_replicas.min
    max_replicas = var.backend_replicas.max

    volume {
      name         = "postgres-data"
      storage_type = "EmptyDir"
    }

    container {
      name   = "backend"
      image  = var.backend_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "PORT"
        value = "3001"
      }

      env {
        name  = "INITIALIZE_DATABASE"
        value = "true"
      }

      env {
        name  = "FRONTEND_ORIGIN"
        value = var.frontend_origin
      }

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }

      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
      }
    }
    container {
      name   = "database"
      image  = var.database_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "POSTGRES_USER"
        value = "ctrl_alt_elite"
      }

      env {
        name        = "POSTGRES_PASSWORD"
        secret_name = "database-password"
      }

      env {
        name  = "POSTGRES_DB"
        value = "ctrl_alt_elite"
      }

      env {
        name  = "PGDATA"
        value = "/var/lib/postgresql/data/pgdata"
      }

      volume_mounts {
        name = "postgres-data"
        path = "/var/lib/postgresql/data"
      }
    }

  }

  ingress {
    external_enabled           = true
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
  count = var.enable_practice_storage ? 1 : 0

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

moved {
  from = azurerm_storage_account.practice
  to   = azurerm_storage_account.practice[0]
}

resource "azurerm_key_vault" "example" {
  name                       = var.key_vault_name
  location                   = module.resource_group.resource_group_location
  resource_group_name        = module.resource_group.resource_group_name
  rbac_authorization_enabled = true
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  soft_delete_retention_days = 7
  purge_protection_enabled   = true

  sku_name = "standard"


}
data "azurerm_client_config" "current" {}


