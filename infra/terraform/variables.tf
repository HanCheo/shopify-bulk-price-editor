variable "project_id" {
  type        = string
  default     = "shopify-rytmel"
  description = "Personal GCP project ID (product-based naming only)"

  validation {
    condition     = can(regex("^shopify-rytmel(-(dev|staging|prod))?$", lower(var.project_id)))
    error_message = "project_id must use product-based personal naming (shopify-rytmel); company projects and owner-handle IDs are rejected."
  }
}

variable "personal_gcp_account" {
  type        = string
  default     = "05.hanch.it@gmail.com"
  description = "Expected personal Google account email (fail-closed credential guard)"

  validation {
    condition     = lower(var.personal_gcp_account) == "05.hanch.it@gmail.com"
    error_message = "personal_gcp_account must be the isolated personal Google account (05.hanch.it@gmail.com)."
  }
}

variable "container_image" {
  type        = string
  default     = ""
  description = "Optional Artifact Registry container image URI override (defaults to <region>-docker.pkg.dev/<project>/<service>/<service>:latest)"
}

variable "shopify_api_key" {
  type        = string
  description = "Shopify Partner App Client ID"
}

variable "shopify_api_secret" {
  type        = string
  sensitive   = true
  description = "Shopify Partner App Client Secret"
}

variable "database_url" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Optional PostgreSQL connection string (leave empty to use Google Cloud Firestore default)"
}

variable "cron_secret" {
  type        = string
  sensitive   = true
  description = "Shared secret sent by Cloud Scheduler in X-Cron-Secret"
}

variable "region" {
  type        = string
  default     = "us-east4"
  description = "GCP region (us-east4 Northern Virginia is Cloud Run Tier 1 free-tier eligible)"
}

variable "service_name" {
  type        = string
  default     = "rytmel"
  description = "Cloud Run service and Artifact Registry repository name"

  validation {
    condition     = can(regex("^rytmel(-(dev|staging|prod))?$", lower(var.service_name)))
    error_message = "service_name must use product-based naming (rytmel) without owner handles."
  }
}

variable "max_instances" {
  type        = number
  default     = 3
  description = "Maximum Cloud Run container instances"
}

variable "shopify_scopes" {
  type        = string
  default     = "read_products,write_products,read_inventory,write_inventory,read_markets,read_discounts,write_discounts"
  description = "Comma-separated Shopify OAuth scopes"
}

variable "shopify_billing_test" {
  type        = bool
  default     = true
  description = "Enable Shopify Billing test mode (set false only for live production charges)"
}

variable "public_host" {
  type        = string
  default     = ""
  description = "Optional custom public origin (leave empty to auto-resolve from incoming request Host)"
}

variable "scheduler_cron" {
  type        = string
  default     = "*/5 * * * *"
  description = "Cloud Scheduler cron (defaults to every 5 minutes on Firestore; use \"*/15 * * * *\" for Neon free tier)"
}
