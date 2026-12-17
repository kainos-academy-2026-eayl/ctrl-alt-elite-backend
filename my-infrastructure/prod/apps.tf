locals {
  frontend_app_name = "ctrl-alt-elite-frontend-prod"
  frontend_url      = "https://${local.frontend_app_name}.${azurerm_container_app_environment.prod.default_domain}"
  vault_uri         = trimsuffix(azurerm_key_vault.this.vault_uri, "/")

  # The IDs are only set when sign-in is enabled so a disabled deployment
  # carries no Entra config.
  entra_env = var.entra_staff_enabled ? {
    ENTRA_TENANT_ID = var.entra_tenant_id
    ENTRA_CLIENT_ID = var.entra_client_id
  } : {}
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

  # Referenced only when enabled: the Key Vault secret must exist first.
  dynamic "secret" {
    for_each = var.entra_staff_enabled ? ["entra-client-secret"] : []
    content {
      name                = secret.value
      key_vault_secret_id = "${local.vault_uri}/secrets/${secret.value}"
      identity            = azurerm_user_assigned_identity.app.id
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
        name  = "BACKEND_ORIGIN"
        value = "https://${azurerm_container_app.backend.name}.internal.${azurerm_container_app_environment.prod.default_domain}"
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
        # Must exactly match the redirect URI registered on the prod Entra app.
        for_each = var.entra_staff_enabled ? ["${local.frontend_url}/auth/microsoft/callback"] : []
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
  name                         = "ctrl-alt-elite-backend-prod"
  resource_group_name          = module.resource_group.resource_group_name
  container_app_environment_id = azurerm_container_app_environment.prod.id
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"

  lifecycle {
    # The promotion workflow owns the backend image.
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
    # Points at ctrl_alt_elite_prod on the shared Flexible Server (see shared-database/README.md).
    name                = "database-url"
    key_vault_secret_id = "${local.vault_uri}/secrets/database-url"
    identity            = azurerm_user_assigned_identity.app.id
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
