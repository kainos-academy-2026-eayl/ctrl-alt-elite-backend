locals {
  tags         = merge({ Environment = "shared", managed_by = "terraform" }, var.tags)
  environments = toset(["dev", "prod"])
}

resource "azurerm_resource_group" "this" {
  name     = var.resource_group_name
  location = var.location
  tags     = local.tags
}

resource "azurerm_postgresql_flexible_server" "this" {
  #checkov:skip=CKV_AZURE_136:Geo-redundant backups are not needed for the academy project; 7-day local PITR is the accepted recovery target
  #checkov:skip=CKV2_AZURE_57:Private endpoint deferred; the Container Apps environments have no VNet, so public access with TLS and per-role passwords is the accepted design
  name                          = var.server_name
  resource_group_name           = azurerm_resource_group.this.name
  location                      = azurerm_resource_group.this.location
  version                       = "17"
  sku_name                      = var.postgres_sku
  storage_mb                    = 32768
  backup_retention_days         = 7
  geo_redundant_backup_enabled  = false
  public_network_access_enabled = true

  administrator_login               = "pgadmin"
  administrator_password_wo         = var.admin_password # write-only: not kept in state
  administrator_password_wo_version = var.admin_password_version

  authentication {
    password_auth_enabled         = true
    active_directory_auth_enabled = false
  }

  tags = local.tags

  lifecycle {
    # Holds dev and prod data.
    prevent_destroy = true
    # Azure picks the zone at creation; don't fight it on later plans.
    ignore_changes = [zone]
  }
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  for_each  = local.environments
  name      = "ctrl_alt_elite_${each.key}"
  server_id = azurerm_postgresql_flexible_server.this.id
  charset   = "UTF8"
  collation = "en_US.utf8"

  lifecycle {
    prevent_destroy = true
  }
}

# Same as the portal checkbox "Allow public access from any Azure service within Azure to this server".
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  #checkov:skip=CKV2_AZURE_26:Container Apps have no fixed outbound IP without a VNet, so Allow Azure services is required; TLS, per-role passwords and revoked CONNECT protect the data
  name             = "AllowAllAzureServicesAndResourcesWithinAzureIps"
  server_id        = azurerm_postgresql_flexible_server.this.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "admin" {
  for_each         = var.admin_ip_allowlist
  name             = each.key
  server_id        = azurerm_postgresql_flexible_server.this.id
  start_ip_address = each.value
  end_ip_address   = each.value
}
