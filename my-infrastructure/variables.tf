# -----------------------------------------------------------------------------
# Input variables: the "parameters" of this configuration.
# Values are supplied (lowest -> highest priority) via:
#   default below -> TF_VAR_<name> env var -> terraform.tfvars / *.auto.tfvars
#   -> -var-file=... -> -var 'name=value'
# Variables with no default are REQUIRED; Terraform will prompt if missing.
# -----------------------------------------------------------------------------

variable "resource_group_name" {
  description = "Name of the Azure resource group to create"
  type        = string
  # No default: the name is required so you never deploy with a generic one.

  # Azure rule: 1-90 chars of letters, digits, . _ - ( ), and cannot end in "."
  # can() returns false instead of erroring when regex() finds no match.
  validation {
    condition     = can(regex("^[-\\w\\.\\(\\)]{0,89}[-\\w\\(\\)]$", var.resource_group_name))
    error_message = "Resource group name must be 1-90 characters (letters, digits, . _ - ( )) and must not end with a period."
  }
}

variable "location" {
  description = "Azure region to deploy into"
  type        = string
  default     = "uksouth" # sensible default: our primary UK region

  # Restrict to approved regions (e.g. for data residency).
  validation {
    condition     = contains(["uksouth", "ukwest"], var.location)
    error_message = "Location must be either uksouth or ukwest."
  }
}

variable "environment" {
  description = "Deployment environment (dev, test or prod)"
  type        = string
  default     = "dev" # safest default: never accidentally target prod

  # contains() checks the value is in the allowed list; plan fails otherwise.
  validation {
    condition     = contains(["dev", "test", "prod"], var.environment)
    error_message = "Environment must be one of: dev, test, prod."
  }
}

variable "owner" {
  description = "Person or team responsible for these resources (used as a tag)"
  type        = string
  default     = "caolan"
}

variable "tags" {
  description = "Additional tags to merge onto the default tags"
  type        = map(string) # a map of string keys to string values
  default     = {}          # empty map = no extra tags unless provided
}

variable "jwt_secret" {
  description = "Secret used by the backend to sign JWTs"
  type        = string
  sensitive   = true
}

variable "acr_login_server" {
  description = "Azure Container Registry login server"
  type        = string
}

variable "backend_image" {
  description = "Complete backend image reference, including tag"
  type        = string
}

variable "frontend_origin" {
  description = "Public frontend origin permitted by backend CORS"
  type        = string
}

variable "container_app_environment_name" {
  description = "Name of the Azure Container App Environment"
  type        = string
}

variable "frontend_image" {
  description = "Complete frontend image reference, including tag"
  type        = string
}

variable "database_password" {
  description = "Password used by the PostgreSQL sidecar"
  type        = string
  sensitive   = true
}

variable "database_image" {
  description = "PostgreSQL image used by the database sidecar"
  type        = string
  default     = "postgres:17-alpine"
}

variable "frontend_app_name" {
  description = "Frontend Container App name (dev keeps its original name so it is not replaced)"
  type        = string
}

variable "backend_app_name" {
  description = "Backend Container App name (dev keeps its original name so it is not replaced)"
  type        = string
}

variable "key_vault_name" {
  description = "Key Vault name; must be globally unique across Azure"
  type        = string

  validation {
    condition     = can(regex("^[a-zA-Z][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$", var.key_vault_name))
    error_message = "Key Vault name must be 3-24 characters, start with a letter, and use only letters, digits and hyphens."
  }
}

variable "frontend_replicas" {
  description = "Minimum and maximum frontend replicas"
  type        = object({ min = number, max = number })
  default     = { min = 1, max = 1 }

  validation {
    condition     = var.frontend_replicas.min >= 0 && var.frontend_replicas.min <= var.frontend_replicas.max
    error_message = "Frontend replicas: min must be 0 or more and not exceed max."
  }
}

variable "backend_replicas" {
  description = "Minimum and maximum backend replicas"
  type        = object({ min = number, max = number })
  default     = { min = 1, max = 1 }

  validation {
    condition     = var.backend_replicas.min <= var.backend_replicas.max && var.backend_replicas.max == 1
    error_message = "Backend must run at most 1 replica while the database is a sidecar."
  }
}

variable "feature_flags" {
  description = "Environment-specific feature flags, added to the frontend as environment variables"
  type        = map(string)
  default     = {}
}

variable "enable_practice_storage" {
  description = "Create the Terraform practice storage account (dev only)"
  type        = bool
  default     = false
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
