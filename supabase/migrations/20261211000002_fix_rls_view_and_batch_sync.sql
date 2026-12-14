-- ============================================================================
-- Migration 002: Fix RLS, Grants, View Security, & Analytics Indexes
-- Target Supabase Project: dqdffbgxusdmsuhjcqxr
-- Aman dijalankan ulang (idempotent) di Supabase SQL Editor.
-- ============================================================================

-- 1. Pastikan role anon & authenticated memiliki grant eksplisit
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on table public.tx_sites to anon, authenticated;
grant select, insert, update, delete on table public.upload_batches to anon, authenticated;
grant select, insert, update, delete on table public.walkaround_logs to anon, authenticated;
grant select, insert, update, delete on table public.meter_readings to anon, authenticated;

-- 2. Pastikan constraint status upload_batches valid
alter table public.upload_batches
  drop constraint if exists upload_batches_status_check;
alter table public.upload_batches
  add constraint upload_batches_status_check
  check (status in ('processing', 'completed', 'empty', 'failed'));

-- 3. Pastikan constraint site_code tx_sites fleksibel untuk semua kode TX TOMS
alter table public.tx_sites
  drop constraint if exists tx_sites_site_code_format;
alter table public.tx_sites
  add constraint tx_sites_site_code_format
  check (site_code ~ '^TX-[A-Z0-9-]+$');

-- 4. Pastikan RLS policy eksplisit untuk SELECT, INSERT, UPDATE, DELETE
alter table public.tx_sites enable row level security;
alter table public.upload_batches enable row level security;
alter table public.walkaround_logs enable row level security;
alter table public.meter_readings enable row level security;

-- tx_sites
drop policy if exists "tx_sites_all_access" on public.tx_sites;
drop policy if exists "tx_sites_select" on public.tx_sites;
drop policy if exists "tx_sites_insert" on public.tx_sites;
drop policy if exists "tx_sites_update" on public.tx_sites;
drop policy if exists "tx_sites_delete" on public.tx_sites;
create policy "tx_sites_select" on public.tx_sites for select to anon, authenticated using (true);
create policy "tx_sites_insert" on public.tx_sites for insert to anon, authenticated with check (true);
create policy "tx_sites_update" on public.tx_sites for update to anon, authenticated using (true) with check (true);
create policy "tx_sites_delete" on public.tx_sites for delete to anon, authenticated using (true);

-- upload_batches
drop policy if exists "upload_batches_all_access" on public.upload_batches;
drop policy if exists "upload_batches_select" on public.upload_batches;
drop policy if exists "upload_batches_insert" on public.upload_batches;
drop policy if exists "upload_batches_update" on public.upload_batches;
drop policy if exists "upload_batches_delete" on public.upload_batches;
create policy "upload_batches_select" on public.upload_batches for select to anon, authenticated using (true);
create policy "upload_batches_insert" on public.upload_batches for insert to anon, authenticated with check (true);
create policy "upload_batches_update" on public.upload_batches for update to anon, authenticated using (true) with check (true);
create policy "upload_batches_delete" on public.upload_batches for delete to anon, authenticated using (true);

-- walkaround_logs
drop policy if exists "walkaround_logs_all_access" on public.walkaround_logs;
drop policy if exists "walkaround_logs_select" on public.walkaround_logs;
drop policy if exists "walkaround_logs_insert" on public.walkaround_logs;
drop policy if exists "walkaround_logs_update" on public.walkaround_logs;
drop policy if exists "walkaround_logs_delete" on public.walkaround_logs;
create policy "walkaround_logs_select" on public.walkaround_logs for select to anon, authenticated using (true);
create policy "walkaround_logs_insert" on public.walkaround_logs for insert to anon, authenticated with check (true);
create policy "walkaround_logs_update" on public.walkaround_logs for update to anon, authenticated using (true) with check (true);
create policy "walkaround_logs_delete" on public.walkaround_logs for delete to anon, authenticated using (true);

-- meter_readings
drop policy if exists "meter_readings_all_access" on public.meter_readings;
drop policy if exists "meter_readings_select" on public.meter_readings;
drop policy if exists "meter_readings_insert" on public.meter_readings;
drop policy if exists "meter_readings_update" on public.meter_readings;
drop policy if exists "meter_readings_delete" on public.meter_readings;
create policy "meter_readings_select" on public.meter_readings for select to anon, authenticated using (true);
create policy "meter_readings_insert" on public.meter_readings for insert to anon, authenticated with check (true);
create policy "meter_readings_update" on public.meter_readings for update to anon, authenticated using (true) with check (true);
create policy "meter_readings_delete" on public.meter_readings for delete to anon, authenticated using (true);

-- 5. Perbarui view v_upload_batch_summaries dengan security_invoker & grant SELECT
create or replace view public.v_upload_batch_summaries
with (security_invoker = true) as
select
  ub.id,
  ub.site_code,
  ts.city_name,
  ts.is_sfn,
  ub.period_month,
  ub.period_start,
  ub.period_end,
  ub.file_name,
  ub.storage_bucket,
  ub.storage_path,
  ub.status,
  ub.total_rows,
  ub.total_readings,
  ub.equipment_count,
  ub.equipment_catalog,
  ub.warnings,
  ub.error_message,
  ub.uploaded_at,
  ub.processed_at
from public.upload_batches ub
join public.tx_sites ts on ts.site_code = ub.site_code;

grant select on public.v_upload_batch_summaries to anon, authenticated;

-- 6. Index tambahan untuk query Dashboard Analisa TX (multi-bulan, paginasi cepat)
create index if not exists idx_walkaround_logs_period_site_time
  on public.walkaround_logs (period_month, site_code, logged_at);

create index if not exists idx_meter_readings_period_site_time
  on public.meter_readings (period_month, site_code, logged_at);

create index if not exists idx_meter_readings_period_eq_param
  on public.meter_readings (period_month, eq_code, parameter_name);

-- 7. Pastikan policy Storage bucket toms-logsheets aktif
drop policy if exists "toms_logsheets_select" on storage.objects;
create policy "toms_logsheets_select"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_insert" on storage.objects;
create policy "toms_logsheets_insert"
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_update" on storage.objects;
create policy "toms_logsheets_update"
  on storage.objects for update to anon, authenticated
  using (bucket_id = 'toms-logsheets')
  with check (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_delete" on storage.objects;
create policy "toms_logsheets_delete"
  on storage.objects for delete to anon, authenticated
  using (bucket_id = 'toms-logsheets');
