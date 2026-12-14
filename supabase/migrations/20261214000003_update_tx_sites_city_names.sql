-- ============================================================================
-- Migration 003: Lengkapi city_name & flag is_sfn pada tabel tx_sites
-- Target Supabase Project: dqdffbgxusdmsuhjcqxr
-- ============================================================================

update public.tx_sites
set
  city_name = case
    when site_code = 'TX-PLK-001' then 'Palangkaraya 1'
    when site_code = 'TX-PLK-002' then 'Palangkaraya 2'
    when site_code = 'TX-PTK-001' then 'Pontianak 1'
    when site_code = 'TX-PTK-002' then 'Pontianak 2'
    when site_code like 'TX-BDL%' then 'Bandar Lampung'
    when site_code like 'TX-BKT%' then 'Bukittinggi'
    when site_code like 'TX-CLG%' then 'Cilegon'
    when site_code like 'TX-DPS%' then 'Denpasar'
    when site_code like 'TX-JBI%' then 'Jambi'
    when site_code like 'TX-KND%' then 'Kendari'
    when site_code like 'TX-KRS%' then 'Karangasem'
    when site_code like 'TX-KTK%' then 'Kualatungkal'
    when site_code like 'TX-MND%' then 'Manado'
    when site_code like 'TX-MNK%' then 'Manokwari'
    when site_code like 'TX-MRK%' then 'Merauke'
    when site_code like 'TX-MTR%' then 'Mataram'
    when site_code like 'TX-PDG%' then 'Padang'
    when site_code like 'TX-PKB%' then 'Pekanbaru'
    when site_code like 'TX-PLK%' then 'Palangkaraya 1'
    when site_code like 'TX-PMS%' then 'Pematang Siantar'
    when site_code like 'TX-PNN%' then 'Painan'
    when site_code like 'TX-PTK%' then 'Pontianak 1'
    when site_code like 'TX-SGR%' then 'Singaraja'
    when site_code like 'TX-SLK%' then 'Solok'
    when site_code like 'TX-SOE%' then 'Soe'
    when site_code like 'TX-TRT%' then 'Ternate'
    else city_name
  end,
  is_sfn = case
    when site_code like 'TX-BKT%'
      or site_code like 'TX-KRS%'
      or site_code like 'TX-SGR%'
      or site_code like 'TX-SLK%' then true
    else is_sfn
  end;
