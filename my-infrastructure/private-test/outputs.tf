output "container_app_environment_id" {
  description = "Container Apps environment for a later isolated test deployment."
  value       = azurerm_container_app_environment.test.id
}

output "postgres_fqdn" {
  description = "Private PostgreSQL hostname, resolvable inside the test virtual network."
  value       = azurerm_postgresql_flexible_server.test.fqdn
}

output "database_name" {
  value = azurerm_postgresql_flexible_server_database.test.name
}

output "key_vault_uri" {
  description = "Dedicated test vault for the backend connection and signing secrets."
  value       = azurerm_key_vault.test.vault_uri
}

output "backend_identity_principal_id" {
  description = "Principal ID of the isolated backend identity."
  value       = azurerm_user_assigned_identity.backend.principal_id
}
