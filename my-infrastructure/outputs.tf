output "resource_group_id" {
  description = "The Azure resource ID of the resource group"
  value       = module.resource_group.resource_group_id
}

output "resource_group_name" {
  description = "Name of the resource group"
  value       = module.resource_group.resource_group_name
}

output "resource_group_location" {
  description = "Region the resource group was deployed to"
  value       = module.resource_group.resource_group_location
}

output "common_tags" {
  description = "Tags applied to resources"
  value       = local.common_tags
}

output "frontend_url" {
  description = "Public URL of the frontend Container App"
  value       = "https://${azurerm_container_app.frontend.name}.${module.container_app_environment.container_app_environment_default_domain}"
}


output "log_analytics_workspace_id" {
  description = "Resource ID of the Log Analytics workspace (select this as the Grafana logs data source)"
  value       = azurerm_log_analytics_workspace.this.id
}

output "application_insights_name" {
  description = "Application Insights resource holding availability results"
  value       = azurerm_application_insights.this.name
}
