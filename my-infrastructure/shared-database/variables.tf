variable "resource_group_name" {
  description = "Name of the resource group that holds the shared PostgreSQL server"
  type        = string

  validation {
    condition     = can(regex("^[-\\w\\.\\(\\)]{0,89}[-\\w\\(\\)]$", var.resource_group_name))
    error_message = "Resource group name must be 1-90 characters (letters, digits, . _ - ( )) and must not end with a period."
  }
}

variable "location" {
  description = "Azure region to deploy into"
  type        = string
  default     = "uksouth"

  validation {
    condition     = contains(["uksouth", "ukwest"], var.location)
    error_message = "Location must be either uksouth or ukwest."
  }
}

variable "server_name" {
  description = "Flexible Server name; becomes <name>.postgres.database.azure.com and must be globally unique"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$", var.server_name))
    error_message = "Server name must be 3-63 characters of lowercase letters, digits and hyphens, and must not start or end with a hyphen."
  }
}

variable "postgres_sku" {
  description = "Flexible Server compute SKU"
  type        = string
  default     = "B_Standard_B1ms"
}

variable "admin_password" {
  description = "Server admin password; operators only, never used by the apps"
  type        = string
  sensitive   = true
  ephemeral   = true
}

variable "admin_password_version" {
  description = "Increment when rotating admin_password"
  type        = number
  default     = 1
}

variable "admin_ip_allowlist" {
  description = "Optional operator IPs for psql/VS Code access, name => IPv4"
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for ip in values(var.admin_ip_allowlist) : can(cidrhost("${ip}/32", 0))])
    error_message = "Every admin_ip_allowlist value must be a single IPv4 address."
  }
}

variable "alert_email_address" {
  description = "Team email address that receives the server's Azure Monitor alerts"
  type        = string
  sensitive   = true
}

variable "tags" {
  description = "Additional tags to merge onto the default tags"
  type        = map(string)
  default     = {}
}
