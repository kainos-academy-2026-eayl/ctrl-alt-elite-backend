output "postgres_fqdn" {
  description = "Hostname the apps connect to (dev: database_host in dev.tfvars; prod: the Key Vault database-url)"
  value       = azurerm_postgresql_flexible_server.this.fqdn
}

output "database_names" {
  description = "Database name per environment"
  value       = { for k, d in azurerm_postgresql_flexible_server_database.app : k => d.name }
}
