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

variable "database_image" {
  description = "Full PostgreSQL image reference from the release manifest tested in dev"
  type        = string
}
