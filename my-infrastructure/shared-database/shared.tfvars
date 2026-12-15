# Values for the shared PostgreSQL server. No secrets: the admin password and
# alert email come from TF_VAR_admin_password and TF_VAR_alert_email_address.
# Use with: terraform plan -var-file=shared.tfvars
resource_group_name = "rg-ctrl-alt-elite-tf-shared"
server_name         = "psql-ctrl-alt-elite"

tags = {
  project = "ctrl-alt-elite"
}
