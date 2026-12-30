-- ============================================================================
-- Migration: Outlier & Sanity Guard + Idempotency Hash + Freshness Metadata
-- Applies cleanly to BOTH Rented Mux (`upload_batches`, `meter_readings`)
-- and Mux Sendiri (`own_upload_batches`, `own_meter_readings`) on dqdffbgxusdmsuhjcqxr.
-- Idempotent: aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

-- 1. Rented Mux tables: outlier & freshness columns
alter table public.meter_readings
  add column if not exists is_outlier boolean not null default false,
  add column if not exists clean_value double precision,
  add column if not exists outlier_reason text;

alter table public.upload_batches
  add column if not exists source_file_hash text,
  add column if not exists outlier_count integer not null default 0;

create index if not exists idx_meter_readings_is_outlier
  on public.meter_readings (period_month, site_code, is_outlier);
create index if not exists idx_upload_batches_file_hash
  on public.upload_batches (site_code, source_file_hash);

-- 2. Own Mux tables: outlier & freshness columns
alter table public.own_meter_readings
  add column if not exists is_outlier boolean not null default false,
  add column if not exists clean_value double precision,
  add column if not exists outlier_reason text;

alter table public.own_upload_batches
  add column if not exists source_file_hash text,
  add column if not exists outlier_count integer not null default 0;

create index if not exists idx_own_meter_readings_is_outlier
  on public.own_meter_readings (period_month, site_code, is_outlier);
create index if not exists idx_own_upload_batches_file_hash
  on public.own_upload_batches (site_code, source_file_hash);

-- 3. Backfill clean_value & is_outlier untuk C/N di luar 0-45 dB pada data existing
update public.meter_readings
set
  is_outlier = (numeric_value is not null and (numeric_value < 0 or numeric_value > 45)),
  clean_value = case
    when numeric_value is not null and (numeric_value < 0 or numeric_value > 45) then null
    else numeric_value
  end,
  outlier_reason = case
    when numeric_value is not null and (numeric_value < 0 or numeric_value > 45)
      then 'C/N di luar rentang wajar (0-45 dB)'
    else null
  end
where parameter_name ~* '\b(?:c\s*/\s*n|cn|mer)\b'
  and parameter_name !~* 'lock'
  and clean_value is null
  and numeric_value is not null;

update public.own_meter_readings
set
  is_outlier = (numeric_value is not null and (numeric_value < 0 or numeric_value > 45)),
  clean_value = case
    when numeric_value is not null and (numeric_value < 0 or numeric_value > 45) then null
    else numeric_value
  end,
  outlier_reason = case
    when numeric_value is not null and (numeric_value < 0 or numeric_value > 45)
      then 'C/N di luar rentang wajar (0-45 dB)'
    else null
  end
where parameter_name ~* '\b(?:c\s*/\s*n|cn|mer)\b'
  and parameter_name !~* 'lock'
  and clean_value is null
  and numeric_value is not null;

-- 4. Perbarui view v_upload_batch_summaries & v_own_upload_batch_summaries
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
  ub.processed_at,
  ub.source_file_hash,
  ub.outlier_count
from public.upload_batches ub
join public.tx_sites ts on ts.site_code = ub.site_code;

grant select on public.v_upload_batch_summaries to anon, authenticated;

create or replace view public.v_own_upload_batch_summaries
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
  ub.processed_at,
  ub.source_file_hash,
  ub.outlier_count
from public.own_upload_batches ub
join public.own_tx_sites ts on ts.site_code = ub.site_code
where ts.site_code not ilike 'TX-KND%'
  and ts.site_code not ilike 'TX-KDI%'
  and ts.city_name not ilike '%kendari%';

grant select on public.v_own_upload_batch_summaries to anon, authenticated;
