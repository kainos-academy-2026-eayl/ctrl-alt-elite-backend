locals {
  # B1ms allows about 50 connections, and each app role is limited to 20.
  server_alerts = {
    cpu = {
      metric      = "cpu_percent"
      threshold   = 80
      description = "Shared PostgreSQL server CPU above 80% for 5 minutes"
    }
    storage = {
      metric      = "storage_percent"
      threshold   = 80
      description = "Shared PostgreSQL server storage above 80%"
    }
    connections = {
      metric      = "active_connections"
      threshold   = 40
      description = "Shared PostgreSQL server has more than 40 active connections"
    }
  }
}

resource "azurerm_monitor_action_group" "team" {
  name                = "ag-ctrl-alt-elite-shared"
  resource_group_name = azurerm_resource_group.this.name
  short_name          = "cae-shared"

  email_receiver {
    name                    = "team-email"
    email_address           = var.alert_email_address
    use_common_alert_schema = true
  }

  tags = local.tags
}

resource "azurerm_monitor_metric_alert" "server" {
  for_each = local.server_alerts

  name                = "alert-postgres-${each.key}-shared"
  resource_group_name = azurerm_resource_group.this.name
  scopes              = [azurerm_postgresql_flexible_server.this.id]
  description         = each.value.description
  severity            = 2
  frequency           = "PT1M"
  window_size         = "PT5M"

  criteria {
    metric_namespace = "Microsoft.DBforPostgreSQL/flexibleServers"
    metric_name      = each.value.metric
    aggregation      = "Average"
    operator         = "GreaterThan"
    threshold        = each.value.threshold
  }

  action {
    action_group_id = azurerm_monitor_action_group.team.id
  }

  tags = local.tags
}
