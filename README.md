# Analisa Rented Mux (TX) — TOMS Logsheet Uploader & Analytics Dashboard

Aplikasi web untuk mengupload logsheet bulanan TOMS (`.xlsx`) ke Supabase Storage (`toms-logsheets`), menormalisasi data walkaround & meter readings, melakukan `.upsert()` ke PostgreSQL (`dqdffbgxusdmsuhjcqxr`), serta menganalisa performa IRD & Encoder multi-bulan.

## Langkah Setup

1. **Jalankan Migrasi SQL di Supabase**
   Buka **SQL Editor** pada proyek Supabase `dqdffbgxusdmsuhjcqxr`, lalu jalankan secara berurutan:
   - `supabase/migrations/20261211000001_init_toms_rented_mux.sql`
   - `supabase/migrations/20261211000002_fix_rls_view_and_batch_sync.sql`

2. **Re-sync Batch Existing (jika sebelumnya Failed)**
   Buka tab **Upload & Riwayat Batch**, lalu klik **Re-sync Semua Failed** atau tombol **Re-sync Batch** per baris untuk memproses ulang file dari bucket `toms-logsheets` tanpa upload ulang.

3. **Dashboard Analisa TX Multi-Bulan**
   Buka tab **Dashboard Analisa TX** untuk melihat KPI (dengan pembanding bulan sebelumnya), tren IRD & Encoder (Recharts), daftar anomali, rekomendasi teknis otomatis per site, serta export **PDF** dan **PPTX**.

4. **Perintah Pengembangan**
   ```bash
   npm install
   npm run dev
   npm test
   npm run build
   ```
