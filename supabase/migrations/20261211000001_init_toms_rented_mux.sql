-- ============================================================================
-- Migration: Analisa Rented Mux (TX) - TOMS Logsheet Schema & Storage Bucket
-- Target Supabase Project: dqdffbgxusdmsuhjcqxr
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Trigger helper for updated_at
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Table: tx_sites
-- Menyimpan master lokasi pemancar (TX). Beberapa TX di satu kota
-- (misal TX-PLK-001 & TX-PLK-002, TX-PTK-001 & TX-PTK-002) tetap dibedakan
-- secara unik oleh site_code dan dapat difilter berdasarkan city_name.
-- ----------------------------------------------------------------------------
create table if not exists public.tx_sites (
  id uuid primary key default gen_random_uuid(),
  site_code text not null unique,
  city_name text not null,
  is_sfn boolean not null default false,
  raw_header_title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tx_sites_site_code_format check (site_code ~ '^TX-[A-Z0-9]+-[A-Z0-9]+')
);

create index if not exists idx_tx_sites_city_name on public.tx_sites (city_name);
create index if not exists idx_tx_sites_is_sfn on public.tx_sites (is_sfn);

drop trigger if exists trg_tx_sites_updated_at on public.tx_sites;
create trigger trg_tx_sites_updated_at
before update on public.tx_sites
for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Table: upload_batches
-- Menyimpan riwayat upload & status pemrosesan tiap file logsheet bulanan.
-- File 0 baris (seperti TX-PMS-001) tetap tercatat dengan status = 'empty'.
-- ----------------------------------------------------------------------------
create table if not exists public.upload_batches (
  id uuid primary key default gen_random_uuid(),
  site_code text not null references public.tx_sites(site_code) on update cascade on delete restrict,
  period_month text not null,
  period_start date,
  period_end date,
  file_name text not null,
  storage_bucket text not null default 'toms-logsheets',
  storage_path text not null unique,
  status text not null default 'processing',
  total_rows integer not null default 0,
  total_readings integer not null default 0,
  equipment_count integer not null default 0,
  equipment_catalog jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  error_message text,
  uploaded_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint upload_batches_period_month_check check (period_month ~ '^\d{4}-\d{2}$'),
  constraint upload_batches_status_check check (status in ('processing', 'completed', 'empty', 'failed'))
);

create index if not exists idx_upload_batches_site_month
  on public.upload_batches (site_code, period_month);
create index if not exists idx_upload_batches_period_month
  on public.upload_batches (period_month);
create index if not exists idx_upload_batches_status
  on public.upload_batches (status);

drop trigger if exists trg_upload_batches_updated_at on public.upload_batches;
create trigger trg_upload_batches_updated_at
before update on public.upload_batches
for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Table: walkaround_logs
-- Menyimpan 1 baris per waktu pencatatan (timestamp WIB -> ISO +07:00) per TX.
-- Unique key (site_code, logged_at) memastikan .upsert() bersifat idempoten.
-- ----------------------------------------------------------------------------
create table if not exists public.walkaround_logs (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.upload_batches(id) on delete cascade,
  site_code text not null references public.tx_sites(site_code) on update cascade on delete restrict,
  period_month text not null,
  logged_at timestamptz not null,
  raw_timestamp text,
  operator_name text,
  shift text,
  notes text,
  row_number integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint walkaround_logs_period_month_check check (period_month ~ '^\d{4}-\d{2}$'),
  constraint walkaround_logs_site_logged_unique unique (site_code, logged_at)
);

create index if not exists idx_walkaround_logs_batch_id
  on public.walkaround_logs (batch_id);
create index if not exists idx_walkaround_logs_site_month_time
  on public.walkaround_logs (site_code, period_month, logged_at desc);

drop trigger if exists trg_walkaround_logs_updated_at on public.walkaround_logs;
create trigger trg_walkaround_logs_updated_at
before update on public.walkaround_logs
for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Table: meter_readings
-- Menyimpan nilai parameter tiap perangkat (EQ-... · <Model>) untuk setiap
-- walkaround_log. Mendukung nilai numerik ter-normalisasi maupun status teks.
-- ----------------------------------------------------------------------------
create table if not exists public.meter_readings (
  id uuid primary key default gen_random_uuid(),
  walkaround_log_id uuid not null references public.walkaround_logs(id) on delete cascade,
  batch_id uuid not null references public.upload_batches(id) on delete cascade,
  site_code text not null references public.tx_sites(site_code) on update cascade on delete restrict,
  period_month text not null,
  logged_at timestamptz not null,
  eq_code text not null,
  device_model text not null default '',
  parameter_name text not null,
  unit text,
  numeric_value double precision,
  text_value text,
  raw_value text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meter_readings_period_month_check check (period_month ~ '^\d{4}-\d{2}$'),
  constraint meter_readings_unique_key unique (site_code, logged_at, eq_code, parameter_name)
);

create index if not exists idx_meter_readings_walkaround_log_id
  on public.meter_readings (walkaround_log_id);
create index if not exists idx_meter_readings_batch_id
  on public.meter_readings (batch_id);
create index if not exists idx_meter_readings_site_month_eq
  on public.meter_readings (site_code, period_month, eq_code);
create index if not exists idx_meter_readings_param
  on public.meter_readings (parameter_name);

drop trigger if exists trg_meter_readings_updated_at on public.meter_readings;
create trigger trg_meter_readings_updated_at
before update on public.meter_readings
for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. View: v_upload_batch_summaries
-- Memudahkan dashboard memfilter per bulan (period_month), kota (city_name),
-- maupun site_code unik.
-- ----------------------------------------------------------------------------
create or replace view public.v_upload_batch_summaries as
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

-- ----------------------------------------------------------------------------
-- 7. Supabase Storage Bucket: toms-logsheets
-- Folder convention: <YYYY-MM>/<nama_file>, misal 2026-11/logsheet_TX-BDL-001_...xlsx
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'toms-logsheets',
  'toms-logsheets',
  false,
  52428800, -- 50 MB
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/octet-stream'
  ]
)
on conflict (id) do update
set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS) Policies
-- Catatan: Policy berikut mengizinkan role `anon` dan `authenticated` agar
-- upload manual dari frontend segera berfungsi. Untuk produksi dengan login
-- Supabase Auth, ganti `to anon, authenticated` menjadi `to authenticated`.
-- ----------------------------------------------------------------------------
alter table public.tx_sites enable row level security;
alter table public.upload_batches enable row level security;
alter table public.walkaround_logs enable row level security;
alter table public.meter_readings enable row level security;

drop policy if exists "tx_sites_all_access" on public.tx_sites;
create policy "tx_sites_all_access"
  on public.tx_sites
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "upload_batches_all_access" on public.upload_batches;
create policy "upload_batches_all_access"
  on public.upload_batches
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "walkaround_logs_all_access" on public.walkaround_logs;
create policy "walkaround_logs_all_access"
  on public.walkaround_logs
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "meter_readings_all_access" on public.meter_readings;
create policy "meter_readings_all_access"
  on public.meter_readings
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- Storage bucket policies for `toms-logsheets`
drop policy if exists "toms_logsheets_select" on storage.objects;
create policy "toms_logsheets_select"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_insert" on storage.objects;
create policy "toms_logsheets_insert"
  on storage.objects
  for insert
  to anon, authenticated
  with check (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_update" on storage.objects;
create policy "toms_logsheets_update"
  on storage.objects
  for update
  to anon, authenticated
  using (bucket_id = 'toms-logsheets')
  with check (bucket_id = 'toms-logsheets');

drop policy if exists "toms_logsheets_delete" on storage.objects;
create policy "toms_logsheets_delete"
  on storage.objects
  for delete
  to anon, authenticated
  using (bucket_id = 'toms-logsheets');
