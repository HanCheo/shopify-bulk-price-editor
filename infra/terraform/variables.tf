variable "project_id" {
  type        = string
  description = "Personal GCP project ID"
}

variable "personal_gcp_account" {
  type        = string
  description = "Expected personal Google account email (fail-closed credential guard)"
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
  default     = "takt"
  description = "Cloud Run service and Artifact Registry repository name"
}

variable "max_instances" {
  type        = number
  default     = 3
  description = "Maximum Cloud Run container instances"
}

variable "shopify_scopes" {
  type        = string
  default     = "read_products,write_products,read_inventory,write_inventory,read_locations,read_markets,write_markets,read_discounts,write_discounts,read_locales"
  description = "Comma-separated Shopify OAuth scopes"
}

variable "shopify_billing_test" {
  type        = bool
  default     = false
  description = "Force Shopify Billing test mode for all stores (when false, Partner development stores still auto-enable test charges via shop.plan.partnerDevelopment)"
}

variable "public_host" {
  type        = string
  default     = ""
  description = "Optional custom public origin (leave empty to auto-resolve from incoming request Host)"
}

variable "scheduler_cron" {
  type        = string
  default     = "* * * * *"
  description = "Cloud Scheduler cron (defaults to every 1 minute on Firestore; use \"*/15 * * * *\" for Neon free tier)"
}
