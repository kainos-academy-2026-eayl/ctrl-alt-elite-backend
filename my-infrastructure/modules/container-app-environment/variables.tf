variable "container_app_environment_name" {
  type = string
}

variable "resource_group_name" {
  type = string
}

variable "location" {
  type = string
}

variable "tags" {
  type = map(string)
}

variable "log_analytics_workspace_id" {
  description = "ID of the Log Analytics workspace that receives console and system logs"
  type        = string
}