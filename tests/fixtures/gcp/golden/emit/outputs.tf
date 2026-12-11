output "project_app_number" {
  value = google_project.project_app.number
}

output "vnet_main_id" {
  value = google_compute_network.vnet_main.id
}

output "dns_public_name_servers" {
  value = google_dns_managed_zone.dns_public.name_servers
}

output "load_balancer_https_address" {
  value = google_compute_global_address.load_balancer_https.address
}

output "containers_api_url" {
  value = google_cloud_run_v2_service.containers_api.uri
}

output "functions_resize_url" {
  value = google_cloudfunctions2_function.functions_resize.service_config[0].uri
}

output "kubernetes_batch_endpoint" {
  value = google_container_cluster.kubernetes_batch.endpoint
}

output "virtual_machine_bastion_internal_ip" {
  value = google_compute_instance.virtual_machine_bastion.network_interface[0].network_ip
}

output "postgres_orders_private_ip" {
  value = google_sql_database_instance.postgres_orders.private_ip_address
}

output "postgres_orders_app_account" {
  value = google_service_account.postgres_orders_app.email
}

output "redis_cache_sessions_host" {
  value = google_redis_instance.redis_cache_sessions.host
}

output "static_site_site_bucket" {
  value = google_storage_bucket.static_site_site.name
}
