terraform {
  required_version = ">= 1.6.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Optional personal GCS remote state (defaults to local $0 state).
  # Keep local terraform.tfstate* out of git; enable GCS only when desired.
  # backend "gcs" {
  #   bucket = "your-personal-tfstate-bucket"
  #   prefix = "rytmel/prod"
  # }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}

provider "google" {
  alias                 = "identity"
  project               = var.project_id
  region                = var.region
  user_project_override = false
}
