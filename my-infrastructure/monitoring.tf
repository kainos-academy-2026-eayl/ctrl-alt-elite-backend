# -----------------------------------------------------------------------------
# Monitoring: Application Insights (availability test) and Azure Monitor
# alerts that notify the team through an Action Group.
# Logs already flow to azurerm_log_analytics_workspace.this (see main.tf).
# Dashboards use Azure Monitor dashboards with Grafana, which needs no
# Grafana instance: it reads this data with each viewer's own Azure access.
# -----------------------------------------------------------------------------

locals {
  container_apps = {
    frontend = azurerm_container_app.frontend
    backend  = azurerm_container_app.backend
  }

  # CPU allocated to one replica = sum of every container in it (the backend
  # includes its Postgres sidecar). UsageNanoCores is reported per replica,
  # and 1 core = 1,000,000,000 nanocores.
  cpu_alert_threshold_nanocores = {
    for name, app in local.container_apps :
    name => sum(app.template[0].container[*].cpu) * 1000000000 * var.cpu_alert_threshold_percent / 100
  }
}

# --- Application Insights + availability test ---------------------------------

resource "azurerm_application_insights" "this" {
  name                = "appi-ctrl-alt-elite-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  location            = module.resource_group.resource_group_location
  workspace_id        = azurerm_log_analytics_workspace.this.id
  application_type    = "web"
  tags                = local.common_tags
}

resource "azurerm_application_insights_standard_web_test" "frontend" {
  name                    = "avail-frontend-${var.environment}"
  resource_group_name     = module.resource_group.resource_group_name
  location                = module.resource_group.resource_group_location
  application_insights_id = azurerm_application_insights.this.id
  description             = "Checks the public frontend /health endpoint"
  enabled                 = true
  frequency               = 300
  timeout                 = 30
  retry_enabled           = true

  # UK South, UK West and West Europe test agents.
  geo_locations = [
    "emea-ru-msa-edge",
    "emea-se-sto-edge",
    "emea-nl-ams-azr",
  ]

  request {
    url = "https://${azurerm_container_app.frontend.name}.${module.container_app_environment.container_app_environment_default_domain}/health"
  }

  validation_rules {
    expected_status_code        = 200
    ssl_check_enabled           = true
    ssl_cert_remaining_lifetime = 7
  }

  # Azure adds this link tag itself; declaring it stops Terraform showing a diff.
  tags = merge(
    local.common_tags,
    { "hidden-link:${azurerm_application_insights.this.id}" = "Resource" }
  )
}

# --- Action Group + alerts ----------------------------------------------------

resource "azurerm_monitor_action_group" "team" {
  name                = "ag-ctrl-alt-elite-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  short_name          = "cae-${var.environment}"

  email_receiver {
    name                    = "team-email"
    email_address           = var.alert_email_address
    use_common_alert_schema = true
  }

  tags = local.common_tags
}

resource "azurerm_monitor_metric_alert" "server_errors" {
  for_each = local.container_apps

  name                = "alert-${each.key}-5xx-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  scopes              = [each.value.id]
  description         = "${each.key} returned more than ${var.server_error_alert_threshold} HTTP 5xx responses in 5 minutes."
  severity            = 1
  frequency           = "PT1M"
  window_size         = "PT5M"

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "Requests"
    aggregation      = "Total"
    operator         = "GreaterThan"
    threshold        = var.server_error_alert_threshold

    dimension {
      name     = "statusCodeCategory"
      operator = "Include"
      values   = ["5xx"]
    }
  }

  action {
    action_group_id = azurerm_monitor_action_group.team.id
  }

  tags = local.common_tags
}

resource "azurerm_monitor_metric_alert" "high_cpu" {
  for_each = local.container_apps

  name                = "alert-${each.key}-cpu-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  scopes              = [each.value.id]
  description         = "${each.key} average CPU above ${var.cpu_alert_threshold_percent}% of its allocation for 15 minutes."
  severity            = 2
  frequency           = "PT5M"
  window_size         = "PT15M"

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "UsageNanoCores"
    aggregation      = "Average"
    operator         = "GreaterThan"
    threshold        = local.cpu_alert_threshold_nanocores[each.key]
  }

  action {
    action_group_id = azurerm_monitor_action_group.team.id
  }

  tags = local.common_tags
}

resource "azurerm_monitor_metric_alert" "frontend_unavailable" {
  name                = "alert-frontend-availability-${var.environment}"
  resource_group_name = module.resource_group.resource_group_name
  scopes = [
    azurerm_application_insights_standard_web_test.frontend.id,
    azurerm_application_insights.this.id,
  ]
  description = "Frontend /health failed from 2 or more test locations."
  severity    = 0
  frequency   = "PT1M"
  window_size = "PT5M"

  application_insights_web_test_location_availability_criteria {
    web_test_id           = azurerm_application_insights_standard_web_test.frontend.id
    component_id          = azurerm_application_insights.this.id
    failed_location_count = 2
  }

  action {
    action_group_id = azurerm_monitor_action_group.team.id
  }

  tags = local.common_tags
}
