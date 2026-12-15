terraform {
  backend "azurerm" {
    storage_account_name = "ctrlaltelitestate"
    container_name       = "tfstate"
    key                  = "backend-prod.tfstate"
    use_azuread_auth     = true
    use_cli              = true
  }
  required_version = ">= 1.17.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }
  }
}

provider "azurerm" {
  features {}
}
