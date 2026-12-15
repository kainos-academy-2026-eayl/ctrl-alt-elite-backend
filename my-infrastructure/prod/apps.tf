locals {
  frontend_app_name = "ctrl-alt-elite-frontend-prod"
  frontend_url      = "https://${local.frontend_app_name}.${azurerm_container_app_environment.prod.default_domain}"
  vault_uri         = trimsuffix(azurerm_key_vault.this.vault_uri, "/")
}

resource "azurerm_container_app" "frontend" {
  name                         = local.frontend_app_name
  resource_group_name          = module.resource_group.resource_group_name
  container_app_environment_id = azurerm_container_app_environment.prod.id
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  registry {
    server   = var.acr_login_server
    identity = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "jwt-secret"
    key_vault_secret_id = "${local.vault_uri}/secrets/jwt-secret"
    identity            = azurerm_user_assigned_identity.app.id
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
        name  = "BACKEND_ORIGIN"
        value = "https://${azurerm_container_app.backend.name}.internal.${azurerm_container_app_environment.prod.default_domain}"
      }

      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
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
  name                         = "ctrl-alt-elite-backend-prod"
  resource_group_name          = module.resource_group.resource_group_name
  container_app_environment_id = azurerm_container_app_environment.prod.id
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"

  lifecycle {
    # Keep the application container first; Terraform still owns the database image.
    ignore_changes = [template[0].container[0].image]
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.app.id]
  }

  registry {
    server   = var.acr_login_server
    identity = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "jwt-secret"
    key_vault_secret_id = "${local.vault_uri}/secrets/jwt-secret"
    identity            = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = "${local.vault_uri}/secrets/database-url"
    identity            = azurerm_user_assigned_identity.app.id
  }

  secret {
    name                = "postgres-password"
    key_vault_secret_id = "${local.vault_uri}/secrets/postgres-password"
    identity            = azurerm_user_assigned_identity.app.id
  }

  template {
    min_replicas = 1
    max_replicas = 1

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
        name  = "TRUST_PROXY"
        value = "true"
      }

      env {
        name  = "FRONTEND_ORIGIN"
        value = local.frontend_url
      }

      env {
        # Older images don't support catalogue-only startup and must not run the full seed.
        name  = "INITIALIZE_DATABASE"
        value = "false"
      }

      env {
        name  = "INITIALIZE_CATALOGUE_ONLY"
        value = "true"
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
        value = "ctrl_alt_elite_prod"
      }

      env {
        name        = "POSTGRES_PASSWORD"
        secret_name = "postgres-password"
      }

      env {
        name  = "POSTGRES_DB"
        value = "ctrl_alt_elite_prod"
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
