variable "resource_group_name" {
  description = "Name of the new, separate test resource group."
  type        = string
}

variable "name_prefix" {
  description = "Globally unique lowercase prefix for the test resources."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,14}[a-z0-9]$", var.name_prefix)) && !strcontains(var.name_prefix, "--")
    error_message = "Use 3-16 lowercase letters, digits or single hyphens, beginning with a letter."
  }
}

variable "location" {
  description = "Azure region for the isolated test environment."
  type        = string
  default     = "uksouth"
}

variable "postgres_admin_password" {
  description = "PostgreSQL administrator password, supplied securely at plan and apply time."
  type        = string
  sensitive   = true
  ephemeral   = true
}

variable "postgres_admin_password_version" {
  description = "Increment when rotating the write-only administrator password."
  type        = number
  default     = 1
}

variable "postgres_sku" {
  description = "PostgreSQL Flexible Server SKU; confirm availability and price before deployment."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "enable_backend" {
  description = "Deploy the isolated backend after its image, database, and Key Vault secrets are ready."
  type        = bool
  default     = false

  validation {
    condition = !var.enable_backend || (
      var.container_registry_id != "" &&
      var.container_registry_server != "" &&
      var.backend_image != "" &&
      var.frontend_origin != ""
    )
    error_message = "Enabling the backend requires a registry ID, registry server, backend image, and frontend origin."
  }
}

variable "container_registry_id" {
  description = "Resource ID of the registry containing the backend image."
  type        = string
  default     = ""
}

variable "container_registry_server" {
  description = "Login server of the backend image registry."
  type        = string
  default     = ""
}

variable "backend_image" {
  description = "Backend image to deploy to the isolated environment."
  type        = string
  default     = ""
}

variable "frontend_origin" {
  description = "HTTPS origin of the frontend that will use the isolated backend."
  type        = string
  default     = ""

  validation {
    condition     = var.frontend_origin == "" || can(regex("^https://[^/?#]+$", var.frontend_origin))
    error_message = "The frontend origin must be an HTTPS origin without a path, query, or fragment."
  }
}
