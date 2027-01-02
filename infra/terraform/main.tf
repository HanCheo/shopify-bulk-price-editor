locals {
  required_apis = toset([
    "iam.googleapis.com",
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudscheduler.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "firestore.googleapis.com",
  ])

  container_image  = var.container_image != "" ? var.container_image : "${var.region}-docker.pkg.dev/${var.project_id}/${var.service_name}/${var.service_name}:latest"
  has_database_url = nonsensitive(var.database_url != "")

  secret_names = toset(concat(
    ["shopify-api-secret", "cron-secret"],
    local.has_database_url ? ["database-url"] : [],
  ))

  secret_values = merge(
    {
      "shopify-api-secret" = var.shopify_api_secret
      "cron-secret"        = var.cron_secret
    },
    local.has_database_url ? { "database-url" = var.database_url } : {},
  )
}

data "google_client_openid_userinfo" "me" {
  provider = google.identity
}

resource "terraform_data" "personal_account_guard" {
  lifecycle {
    precondition {
      condition     = lower(coalesce(data.google_client_openid_userinfo.me.email, "")) == lower(var.personal_gcp_account)
      error_message = "Active GCP credentials do not match var.personal_gcp_account. Aborting to prevent deploying into the wrong account."
    }
  }
}

resource "google_project_service" "apis" {
  for_each           = local.required_apis
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false

  depends_on = [terraform_data.personal_account_guard]
}

resource "google_artifact_registry_repository" "docker" {
  project       = var.project_id
  location      = var.region
  repository_id = var.service_name
  format        = "DOCKER"
  description   = "Inkbevel Price container images"

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "60s"
    }
  }

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 1
    }
  }

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["artifactregistry.googleapis.com"],
  ]
}

data "google_project" "current" {
  project_id = var.project_id
}

resource "google_project_iam_member" "cloudbuild_sa" {
  for_each = toset([
    "roles/cloudbuild.builds.builder",
    "roles/artifactregistry.writer",
    "roles/logging.logWriter",
  ])

  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${data.google_project.current.number}-compute@developer.gserviceaccount.com"

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["cloudbuild.googleapis.com"],
    google_project_service.apis["iam.googleapis.com"],
  ]
}

resource "google_service_account" "runtime" {
  project      = var.project_id
  account_id   = "${var.service_name}-run"
  display_name = "Inkbevel Price Cloud Run Runtime"

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["iam.googleapis.com"],
  ]
}

resource "google_firestore_database" "default" {
  project                 = var.project_id
  name                    = "(default)"
  location_id             = var.region
  type                    = "FIRESTORE_NATIVE"
  concurrency_mode        = "OPTIMISTIC"
  delete_protection_state = "DELETE_PROTECTION_DISABLED"

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["firestore.googleapis.com"],
  ]
}

resource "google_firestore_field" "snapshot_ttl" {
  project    = var.project_id
  database   = google_firestore_database.default.name
  collection = "job_snapshots"
  field      = "expiresAt"

  ttl_config {}
}

resource "google_firestore_field" "snapshot_chunk_ttl" {
  project    = var.project_id
  database   = google_firestore_database.default.name
  collection = "chunks"
  field      = "expiresAt"

  ttl_config {}
}

resource "google_firestore_field" "snapshot_chunk_shop_index" {
  project    = var.project_id
  database   = google_firestore_database.default.name
  collection = "chunks"
  field      = "shop"

  index_config {
    indexes {
      order       = "ASCENDING"
      query_scope = "COLLECTION_GROUP"
    }
  }
}

resource "google_project_iam_member" "runtime_firestore" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.runtime.email}"

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["firestore.googleapis.com"],
  ]
}

resource "google_secret_manager_secret" "secrets" {
  for_each  = local.secret_names
  project   = var.project_id
  secret_id = "${var.service_name}-${each.key}"

  replication {
    auto {}
  }

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["secretmanager.googleapis.com"],
  ]
}

resource "google_secret_manager_secret_version" "versions" {
  for_each    = local.secret_names
  secret      = google_secret_manager_secret.secrets[each.key].id
  secret_data = local.secret_values[each.key]
}

resource "google_secret_manager_secret_iam_member" "accessors" {
  for_each  = local.secret_names
  project   = var.project_id
  secret_id = google_secret_manager_secret.secrets[each.key].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime.email}"
}

resource "google_cloud_run_v2_service" "takt" {
  project             = var.project_id
  name                = var.service_name
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account                  = google_service_account.runtime.email
    timeout                          = "300s"
    max_instance_request_concurrency = 80

    scaling {
      min_instance_count = 0
      max_instance_count = var.max_instances
    }

    containers {
      image = local.container_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      env {
        name  = "NODE_ENV"
        value = "production"
      }

      env {
        name  = "SCOPES"
        value = var.shopify_scopes
      }

      env {
        name  = "DISABLE_LOCAL_SCHEDULER"
        value = "true"
      }

      env {
        name  = "SHOPIFY_API_KEY"
        value = var.shopify_api_key
      }

      env {
        name  = "SHOPIFY_BILLING_TEST"
        value = var.shopify_billing_test ? "true" : "false"
      }

      dynamic "env" {
        for_each = local.has_database_url ? [] : [
          { name = "STORE_BACKEND", value = "firestore" },
          { name = "FIRESTORE_PROJECT_ID", value = var.project_id },
        ]
        content {
          name  = env.value.name
          value = env.value.value
        }
      }

      dynamic "env" {
        for_each = var.public_host != "" ? [var.public_host] : []
        content {
          name  = "SHOPIFY_APP_URL"
          value = env.value
        }
      }

      env {
        name = "SHOPIFY_API_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.secrets["shopify-api-secret"].secret_id
            version = "latest"
          }
        }
      }

      dynamic "env" {
        for_each = local.has_database_url ? ["database-url"] : []
        content {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.secrets[env.value].secret_id
              version = "latest"
            }
          }
        }
      }

      env {
        name = "CRON_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.secrets["cron-secret"].secret_id
            version = "latest"
          }
        }
      }
    }
  }

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis,
    google_firestore_database.default,
    google_project_iam_member.runtime_firestore,
    google_secret_manager_secret_version.versions,
    google_secret_manager_secret_iam_member.accessors,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.takt.name
  role     = "roles/run.invoker"
  member   = "allUsers"

  depends_on = [terraform_data.personal_account_guard]
}

resource "google_cloud_scheduler_job" "sale_tick" {
  project     = var.project_id
  region      = var.region
  name        = "${var.service_name}-sale-tick"
  description = "Trigger scheduled flash sale activation and auto-revert"
  schedule    = var.scheduler_cron
  time_zone   = "Etc/UTC"

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.takt.uri}/api/cron/tick"
    headers = {
      "X-Cron-Secret" = var.cron_secret
    }
  }

  depends_on = [
    terraform_data.personal_account_guard,
    google_project_service.apis["cloudscheduler.googleapis.com"],
    google_cloud_run_v2_service_iam_member.public_invoker,
  ]
}
