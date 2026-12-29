output "service_url" {
  value       = google_cloud_run_v2_service.rytmel.uri
  description = "Public Cloud Run service URL"
}

output "artifact_registry_repo" {
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.docker.repository_id}"
  description = "Artifact Registry Docker repository URI"
}

output "scheduler_job_name" {
  value       = google_cloud_scheduler_job.sale_tick.name
  description = "Cloud Scheduler flash-sale tick job name"
}

output "runtime_service_account" {
  value       = google_service_account.runtime.email
  description = "Least-privilege Cloud Run runtime service account email"
}

output "firestore_database" {
  value       = google_firestore_database.default.name
  description = "Google Cloud Firestore Native database name"
}
