terraform {
  backend "azurerm" {
    storage_account_name = "ctrlaltelitestate"
    container_name       = "tfstate"
    # key is set per environment at init time:
    #   terraform init -backend-config=dev.backend.hcl   (or prod.backend.hcl)
    use_azuread_auth = true
    use_cli          = true
  }
  required_version = ">= 1.17.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {}
}
