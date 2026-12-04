output "resource_group_name" {
  description = "Name of the prod resource group"
  value       = module.resource_group.resource_group_name
}

output "frontend_url" {
  description = "Public HTTPS URL of the prod frontend"
  value       = local.frontend_url
}

output "container_app_environment_id" {
  description = "Resource ID of the prod Container App Environment"
  value       = azurerm_container_app_environment.prod.id
}

output "container_app_environment_default_domain" {
  description = "Default domain of the prod Container App Environment"
  value       = azurerm_container_app_environment.prod.default_domain
}

output "managed_identity_id" {
  description = "Resource ID of the prod app identity"
  value       = azurerm_user_assigned_identity.app.id
}

output "managed_identity_principal_id" {
  description = "Principal ID of the prod app identity (use this when granting AcrPull and Key Vault access)"
  value       = azurerm_user_assigned_identity.app.principal_id
}

output "managed_identity_client_id" {
  description = "Client ID of the prod app identity"
  value       = azurerm_user_assigned_identity.app.client_id
}

output "key_vault_id" {
  description = "Resource ID of the prod Key Vault"
  value       = azurerm_key_vault.this.id
}

output "key_vault_uri" {
  description = "URI of the prod Key Vault"
  value       = azurerm_key_vault.this.vault_uri
}

output "application_insights_name" {
  description = "Application Insights resource holding prod availability results"
  value       = azurerm_application_insights.this.name
}

output "log_analytics_workspace_id" {
  description = "Resource ID of the prod Log Analytics workspace (select this as the Grafana logs data source)"
  value       = azurerm_log_analytics_workspace.this.id
}

