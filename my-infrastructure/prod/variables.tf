variable "resource_group_name" {
  description = "Name of the Azure resource group to create"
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

variable "environment" {
  description = "Deployment environment"
  type        = string
  default     = "prod"

  validation {
    condition     = contains(["dev", "test", "prod"], var.environment)
    error_message = "Environment must be one of: dev, test, prod."
  }
}

variable "owner" {
  description = "Person or team responsible for these resources (used as a tag)"
  type        = string
}

variable "tags" {
  description = "Additional tags to merge onto the default tags"
  type        = map(string)
  default     = {}
}

variable "container_app_environment_name" {
  description = "Name of the Azure Container App Environment"
  type        = string
}

variable "key_vault_name" {
  description = "Key Vault name; must be globally unique across Azure"
  type        = string

  validation {
    condition     = can(regex("^[a-zA-Z][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$", var.key_vault_name)) && !strcontains(var.key_vault_name, "--")
    error_message = "Key Vault name must be 3-24 characters, start with a letter, use only letters, digits and hyphens, and not contain consecutive hyphens."
  }
}

variable "acr_login_server" {
  description = "Azure Container Registry login server for the prod images"
  type        = string
}

variable "frontend_image" {
  description = "Full ACR image reference for the frontend version tested in dev"
  type        = string
}

variable "backend_image" {
  description = "Full ACR image reference for the backend version tested in dev"
  type        = string
}

variable "alert_email_address" {
  description = "Team email address that receives Azure Monitor alerts"
  type        = string
  sensitive   = true
}

variable "server_error_alert_threshold" {
  description = "Number of HTTP 5xx responses in 5 minutes that triggers the server-error alert"
  type        = number
  default     = 5
}

variable "cpu_alert_threshold_percent" {
  description = "Average CPU, as a percentage of the replica's allocated cores, that triggers the CPU alert"
  type        = number
  default     = 80

  validation {
    condition     = var.cpu_alert_threshold_percent > 0 && var.cpu_alert_threshold_percent <= 100
    error_message = "CPU alert threshold must be between 1 and 100 percent."
  }
}

variable "entra_staff_enabled" {
  description = "Turn on Microsoft Entra staff sign-in. Store entra-client-secret in the prod Key Vault and link staff accounts first"
  type        = bool
  default     = false
}

variable "entra_tenant_id" {
  description = "Directory (tenant) ID of the prod Entra app registration used for staff sign-in"
  type        = string
  default     = ""

  validation {
    condition     = !var.entra_staff_enabled || can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.entra_tenant_id))
    error_message = "entra_tenant_id must be a UUID when entra_staff_enabled is true."
  }
}

variable "entra_client_id" {
  description = "Application (client) ID of the prod Entra app registration used for staff sign-in"
  type        = string
  default     = ""

  validation {
    condition     = !var.entra_staff_enabled || can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.entra_client_id))
    error_message = "entra_client_id must be a UUID when entra_staff_enabled is true."
  }
}
