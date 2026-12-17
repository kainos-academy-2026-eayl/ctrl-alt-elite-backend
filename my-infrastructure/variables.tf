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

variable "database_host" {
  description = "FQDN of the shared Flexible Server"
  type        = string
}

variable "database_password" {
  description = "Password of the ctrl_alt_elite_dev role on the shared server"
  type        = string
  sensitive   = true
}

variable "stripe_secret_key" {
  description = "Stripe secret key (sk_...). Leave empty to disable card payments"
  type        = string
  default     = ""
  sensitive   = true
}

variable "stripe_webhook_secret" {
  description = "Signing secret (whsec_...) of the Stripe Dashboard webhook endpoint for this environment"
  type        = string
  default     = ""
  sensitive   = true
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

variable "enable_test_errors" {
  description = "Expose GET /api/test-error on the backend, which always returns 500, for testing dashboards and alerts"
  type        = bool
  default     = false

  validation {
    condition     = !var.enable_test_errors || var.environment == "dev"
    error_message = "enable_test_errors can only be true in the dev environment."
  }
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
  description = "Turn on Microsoft Entra staff sign-in on the frontend and backend. Link staff accounts before enabling"
  type        = bool
  default     = false
}

variable "entra_tenant_id" {
  description = "Directory (tenant) ID of the single-tenant Entra app registration used for staff sign-in"
  type        = string
  default     = ""

  validation {
    condition     = !var.entra_staff_enabled || can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.entra_tenant_id))
    error_message = "entra_tenant_id must be a UUID when entra_staff_enabled is true."
  }
}

variable "entra_client_id" {
  description = "Application (client) ID of the Entra app registration used for staff sign-in"
  type        = string
  default     = ""

  validation {
    condition     = !var.entra_staff_enabled || can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.entra_client_id))
    error_message = "entra_client_id must be a UUID when entra_staff_enabled is true."
  }
}

variable "entra_client_secret" {
  description = "Client secret of the Entra app registration; only the frontend receives it"
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = !var.entra_staff_enabled || var.entra_client_secret != ""
    error_message = "entra_client_secret is required when entra_staff_enabled is true."
  }
}
