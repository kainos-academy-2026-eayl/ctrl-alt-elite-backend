mock_provider "azurerm" {
  override_during = plan

  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.ManagedIdentity/userAssignedIdentities/test"
      principal_id = "00000000-0000-0000-0000-000000000001"
    }
  }

  mock_resource "azurerm_key_vault" {
    defaults = {
      id        = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.KeyVault/vaults/test"
      vault_uri = "https://kv-cae-test.vault.azure.net/"
    }
  }

  mock_resource "azurerm_container_app_environment" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.App/managedEnvironments/test"
    }
  }
}

variables {
  resource_group_name     = "rg-private-test"
  name_prefix             = "cae-test"
  postgres_admin_password = "not-a-real-password"
}

run "private_database" {
  command = plan

  override_resource {
    target          = azurerm_subnet.postgres
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/virtualNetworks/test/subnets/postgres" }
  }

  override_resource {
    target          = azurerm_subnet.container_apps
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/virtualNetworks/test/subnets/apps" }
  }

  override_resource {
    target          = azurerm_private_dns_zone.postgres
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/privateDnsZones/test.postgres.database.azure.com" }
  }

  assert {
    condition     = !azurerm_postgresql_flexible_server.test.public_network_access_enabled
    error_message = "The test PostgreSQL server must not allow public network access."
  }

  assert {
    condition     = length(azurerm_container_app.backend) == 0
    error_message = "The backend must be disabled until its connection and secrets are ready."
  }

  assert {
    condition     = azurerm_postgresql_flexible_server.test.delegated_subnet_id == azurerm_subnet.postgres.id && azurerm_postgresql_flexible_server.test.private_dns_zone_id == azurerm_private_dns_zone.postgres.id
    error_message = "The database must use the private subnet and DNS zone."
  }

  assert {
    condition     = azurerm_container_app_environment.test.infrastructure_subnet_id == azurerm_subnet.container_apps.id
    error_message = "The test Container Apps environment must use the test virtual network."
  }
}

run "backend_requires_connection_inputs" {
  command = plan

  variables {
    enable_backend = true
  }

  expect_failures = [var.enable_backend]
}

run "backend_connection_is_internal_and_seed_disabled" {
  command = plan

  variables {
    enable_backend            = true
    container_registry_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.ContainerRegistry/registries/test"
    container_registry_server = "test.azurecr.io"
    backend_image             = "test.azurecr.io/backend:test"
    frontend_origin           = "https://frontend.example.test"
  }

  override_resource {
    target          = azurerm_subnet.container_apps
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/virtualNetworks/test/subnets/apps" }
  }

  override_resource {
    target          = azurerm_subnet.postgres
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/virtualNetworks/test/subnets/postgres" }
  }

  override_resource {
    target          = azurerm_private_dns_zone.postgres
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/test/providers/Microsoft.Network/privateDnsZones/test.postgres.database.azure.com" }
  }

  assert {
    condition     = !azurerm_container_app.backend[0].ingress[0].external_enabled
    error_message = "The backend must not expose public ingress."
  }

  assert {
    condition = alltrue([
      for name in ["INITIALIZE_DATABASE", "INITIALIZE_CATALOGUE_ONLY"] :
      lookup({ for env in azurerm_container_app.backend[0].template[0].container[0].env : env.name => env.value }, name, "") == "false"
    ])
    error_message = "Automatic migrations and seed data must stay disabled."
  }

  assert {
    condition = toset([for secret in azurerm_container_app.backend[0].secret : secret.name]) == toset(["database-url", "jwt-secret"]) && alltrue([
      for secret in azurerm_container_app.backend[0].secret :
      startswith(secret.key_vault_secret_id, azurerm_key_vault.test.vault_uri)
    ])
    error_message = "Backend secrets must be retrieved from the dedicated test vault."
  }
}
