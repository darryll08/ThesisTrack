-- ThesisTrack Data Warehouse (thesistrack_dw)
-- Snowflake schema sesuai Laporan Final Project Bab 2-7 (Gambar 1-3).
-- Idempotent: aman dijalankan ulang (npm run dw:init).
-- Setiap statement diakhiri ";" di akhir baris karena runner memecah file per statement.

CREATE SCHEMA IF NOT EXISTS dw_progres;
CREATE SCHEMA IF NOT EXISTS dw_bimbingan;
CREATE SCHEMA IF NOT EXISTS dw_penyelesaian;

-- Log refresh ETL: bukti "refresh terjadwal" (Tabel 11).
CREATE TABLE IF NOT EXISTS public.etl_run_log (
  run_id      serial PRIMARY KEY,
  trigger     varchar(20)  NOT NULL CHECK (trigger IN ('CRON', 'MANUAL', 'BACKFILL')),
  started_at  timestamptz  NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      varchar(10)  NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED')),
  rows_loaded jsonb,
  rejected    jsonb,
  checks      jsonb,
  error       text
);

-- =====================================================================
-- DW 1: dw_progres (Gambar 1)
-- fact_progres_semester -> dim_waktu, dim_prodi, dim_risiko
-- dim_risiko -> dim_status_ta, dim_mahasiswa (sub-dimensi)
-- =====================================================================
CREATE TABLE IF NOT EXISTS dw_progres.dim_waktu (
  -- semester_key = TTTTS: TTTT tahun awal tahun akademik, S 1 = Ganjil (Agu-Jan), 2 = Genap (Feb-Jul).
  semester_key  integer PRIMARY KEY CHECK (semester_key = 0 OR (semester_key BETWEEN 20001 AND 99992 AND semester_key % 10 IN (1, 2))),
  tahun        smallint,
  semester     smallint CHECK (semester IN (1, 2)),
  nama_semester varchar(30) NOT NULL,
  tanggal_awal date,
  tanggal_akhir date
);

CREATE TABLE IF NOT EXISTS dw_progres.dim_prodi (
  prodi_key       serial PRIMARY KEY,
  prodi_id        uuid NOT NULL UNIQUE,
  kode_prodi      varchar(20) NOT NULL,
  nama_prodi      varchar(255) NOT NULL,
  nama_prodi_lama varchar(255),
  tanggal_efektif date
);

CREATE TABLE IF NOT EXISTS dw_progres.dim_status_ta (
  status_key  serial PRIMARY KEY,
  kode_status varchar(20) NOT NULL UNIQUE,
  nama_status varchar(50) NOT NULL
);

CREATE TABLE IF NOT EXISTS dw_progres.dim_mahasiswa (
  mahasiswa_key  serial PRIMARY KEY,
  mahasiswa_id   uuid NOT NULL,
  nim            varchar(50),
  nama_mahasiswa varchar(255) NOT NULL,
  angkatan       smallint,
  berlaku_mulai  date NOT NULL,
  berlaku_sampai date,
  is_current     boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS dim_mahasiswa_current_uq ON dw_progres.dim_mahasiswa (mahasiswa_id) WHERE is_current;

CREATE TABLE IF NOT EXISTS dw_progres.dim_risiko (
  risiko_key      serial PRIMARY KEY,
  status_key      integer NOT NULL REFERENCES dw_progres.dim_status_ta (status_key),
  mahasiswa_key   integer NOT NULL REFERENCES dw_progres.dim_mahasiswa (mahasiswa_key),
  kategori_risiko varchar(20) NOT NULL CHECK (kategori_risiko IN ('RENDAH', 'SEDANG', 'TINGGI', 'TIDAK_BERLAKU')),
  batas_bawah_hari smallint,
  batas_atas_hari  smallint,
  UNIQUE (status_key, mahasiswa_key, kategori_risiko)
);

CREATE TABLE IF NOT EXISTS dw_progres.fact_progres_semester (
  semester_key           integer NOT NULL REFERENCES dw_progres.dim_waktu (semester_key),
  tugas_akhir_id        uuid NOT NULL,
  prodi_key             integer NOT NULL REFERENCES dw_progres.dim_prodi (prodi_key),
  risiko_key            integer NOT NULL REFERENCES dw_progres.dim_risiko (risiko_key),
  tanggal_snapshot      date NOT NULL,
  jumlah_ta             smallint NOT NULL DEFAULT 1 CHECK (jumlah_ta = 1),
  jumlah_milestone      smallint NOT NULL CHECK (jumlah_milestone >= 0),
  milestone_selesai     smallint NOT NULL CHECK (milestone_selesai >= 0),
  persen_progres        numeric(5, 2) NOT NULL CHECK (persen_progres BETWEEN 0 AND 100),
  hari_tanpa_aktivitas  integer CHECK (hari_tanpa_aktivitas >= 0),
  flag_ta_aktif         smallint NOT NULL CHECK (flag_ta_aktif IN (0, 1)),
  flag_risiko_tinggi    smallint NOT NULL CHECK (flag_risiko_tinggi IN (0, 1)),
  flag_memiliki_roadmap smallint NOT NULL CHECK (flag_memiliki_roadmap IN (0, 1)),
  -- shortcut: backfill semester lalu adalah perkiraan dari data saat ini (Laporan 6.2a), ditandai agar bisa dipisahkan.
  is_backfill           boolean NOT NULL DEFAULT false,
  PRIMARY KEY (semester_key, tugas_akhir_id),
  CHECK (milestone_selesai <= jumlah_milestone)
);

-- =====================================================================
-- DW 2: dw_bimbingan (Gambar 2)
-- fact_bimbingan -> dim_waktu, dim_prodi, dim_pembimbing
-- dim_pembimbing -> dim_mahasiswa, dim_dosen (sub-dimensi)
-- Hanya bimbingan yang sudah terlaksana dan direview dosen (status MENUNGGU tidak dimuat).
-- =====================================================================
CREATE TABLE IF NOT EXISTS dw_bimbingan.dim_waktu (LIKE dw_progres.dim_waktu INCLUDING ALL);
CREATE TABLE IF NOT EXISTS dw_bimbingan.dim_prodi (
  prodi_key       serial PRIMARY KEY,
  prodi_id        uuid NOT NULL UNIQUE,
  kode_prodi      varchar(20) NOT NULL,
  nama_prodi      varchar(255) NOT NULL,
  nama_prodi_lama varchar(255),
  tanggal_efektif date
);

CREATE TABLE IF NOT EXISTS dw_bimbingan.dim_mahasiswa (
  mahasiswa_key  serial PRIMARY KEY,
  mahasiswa_id   uuid NOT NULL,
  nim            varchar(50),
  nama_mahasiswa varchar(255) NOT NULL,
  angkatan       smallint,
  berlaku_mulai  date NOT NULL,
  berlaku_sampai date,
  is_current     boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS dim_mahasiswa_current_uq ON dw_bimbingan.dim_mahasiswa (mahasiswa_id) WHERE is_current;

CREATE TABLE IF NOT EXISTS dw_bimbingan.dim_dosen (
  dosen_key  serial PRIMARY KEY,
  dosen_id   uuid NOT NULL UNIQUE,
  nip        varchar(50),
  nama_dosen varchar(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS dw_bimbingan.dim_pembimbing (
  pembimbing_key serial PRIMARY KEY,
  mahasiswa_key  integer NOT NULL REFERENCES dw_bimbingan.dim_mahasiswa (mahasiswa_key),
  dosen_key      integer NOT NULL REFERENCES dw_bimbingan.dim_dosen (dosen_key),
  UNIQUE (mahasiswa_key, dosen_key)
);

CREATE TABLE IF NOT EXISTS dw_bimbingan.fact_bimbingan (
  bimbingan_id        uuid PRIMARY KEY,
  semester_key        integer NOT NULL REFERENCES dw_bimbingan.dim_waktu (semester_key),
  prodi_key           integer NOT NULL REFERENCES dw_bimbingan.dim_prodi (prodi_key),
  pembimbing_key      integer NOT NULL REFERENCES dw_bimbingan.dim_pembimbing (pembimbing_key),
  tanggal_bimbingan   date NOT NULL,
  jumlah_bimbingan    smallint NOT NULL DEFAULT 1 CHECK (jumlah_bimbingan = 1),
  jumlah_tervalidasi  smallint NOT NULL CHECK (jumlah_tervalidasi IN (0, 1)),
  jumlah_perlu_revisi smallint NOT NULL CHECK (jumlah_perlu_revisi IN (0, 1)),
  jam_respons         numeric(10, 2) NOT NULL CHECK (jam_respons >= 0),
  CHECK (jumlah_tervalidasi + jumlah_perlu_revisi = 1)
);

-- =====================================================================
-- DW 3: dw_penyelesaian (Gambar 3)
-- fact_penyelesaian -> dim_waktu, dim_prodi, dim_kategori_durasi
-- dim_prodi -> dim_mahasiswa; dim_kategori_durasi -> dim_status_ta (sub-dimensi)
-- =====================================================================
CREATE TABLE IF NOT EXISTS dw_penyelesaian.dim_waktu (LIKE dw_progres.dim_waktu INCLUDING ALL);
CREATE TABLE IF NOT EXISTS dw_penyelesaian.dim_status_ta (LIKE dw_progres.dim_status_ta INCLUDING ALL);

CREATE TABLE IF NOT EXISTS dw_penyelesaian.dim_mahasiswa (
  mahasiswa_key  serial PRIMARY KEY,
  mahasiswa_id   uuid NOT NULL,
  nim            varchar(50),
  nama_mahasiswa varchar(255) NOT NULL,
  angkatan       smallint,
  berlaku_mulai  date NOT NULL,
  berlaku_sampai date,
  is_current     boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS dim_mahasiswa_current_uq ON dw_penyelesaian.dim_mahasiswa (mahasiswa_id) WHERE is_current;

-- Satu baris = satu program studi untuk satu mahasiswa (Gambar 3).
CREATE TABLE IF NOT EXISTS dw_penyelesaian.dim_prodi (
  prodi_key       serial PRIMARY KEY,
  prodi_id        uuid NOT NULL,
  mahasiswa_key   integer NOT NULL REFERENCES dw_penyelesaian.dim_mahasiswa (mahasiswa_key),
  kode_prodi      varchar(20) NOT NULL,
  nama_prodi      varchar(255) NOT NULL,
  nama_prodi_lama varchar(255),
  tanggal_efektif date,
  UNIQUE (prodi_id, mahasiswa_key)
);

-- Lama pengerjaan dalam semester (1 semester, 2 semester, GAGAL >= 3 semester, MASIH_BERJALAN).
-- GAGAL ada dua baris: TA selesai terlambat (COMPLETED) dan TA yang belum selesai padahal sudah >= 3 semester (ACTIVE).
CREATE TABLE IF NOT EXISTS dw_penyelesaian.dim_kategori_durasi (
  kategori_key         serial PRIMARY KEY,
  status_key           integer NOT NULL REFERENCES dw_penyelesaian.dim_status_ta (status_key),
  kategori_durasi      varchar(20) NOT NULL,
  batas_bawah_semester smallint,
  batas_atas_semester  smallint,
  UNIQUE (status_key, kategori_durasi)
);

-- semester_key = semester TA dimulai, sehingga setiap TA (selesai atau belum) masuk ke satu periode.
CREATE TABLE IF NOT EXISTS dw_penyelesaian.fact_penyelesaian (
  tugas_akhir_id        uuid PRIMARY KEY,
  semester_key           integer NOT NULL REFERENCES dw_penyelesaian.dim_waktu (semester_key),
  prodi_key             integer NOT NULL REFERENCES dw_penyelesaian.dim_prodi (prodi_key),
  kategori_key          integer NOT NULL REFERENCES dw_penyelesaian.dim_kategori_durasi (kategori_key),
  tanggal_mulai         date NOT NULL,
  tanggal_selesai       date,
  jumlah_ta             smallint NOT NULL DEFAULT 1 CHECK (jumlah_ta = 1),
  jumlah_selesai        smallint NOT NULL CHECK (jumlah_selesai IN (0, 1)),
  durasi_hari           integer CHECK (durasi_hari >= 0),
  durasi_semester       smallint NOT NULL CHECK (durasi_semester >= 1),
  jumlah_jadwal_seminar smallint NOT NULL DEFAULT 0 CHECK (jumlah_jadwal_seminar >= 0),
  jumlah_jadwal_sidang  smallint NOT NULL DEFAULT 0 CHECK (jumlah_jadwal_sidang >= 0),
  CHECK ((jumlah_selesai = 1) = (tanggal_selesai IS NOT NULL AND durasi_hari IS NOT NULL))
);

-- =====================================================================
-- Data statis dimensi (Laporan 2.3c, 4.3c, 6.1d)
-- dim_waktu: 22 semester, Ganjil 2020/2021 - Genap 2030/2031.
-- =====================================================================
INSERT INTO dw_progres.dim_waktu (semester_key, tahun, semester, nama_semester, tanggal_awal, tanggal_akhir)
SELECT y * 10 + s, y, s, CASE s WHEN 1 THEN 'Ganjil ' ELSE 'Genap ' END || y || '/' || (y + 1),
       CASE s WHEN 1 THEN make_date(y, 8, 1) ELSE make_date(y + 1, 2, 1) END,
       CASE s WHEN 1 THEN make_date(y + 1, 1, 31) ELSE make_date(y + 1, 7, 31) END
FROM generate_series(2020, 2030) AS y, generate_series(1, 2) AS s
ON CONFLICT (semester_key) DO NOTHING;
INSERT INTO dw_bimbingan.dim_waktu SELECT * FROM dw_progres.dim_waktu ON CONFLICT (semester_key) DO NOTHING;
INSERT INTO dw_penyelesaian.dim_waktu SELECT * FROM dw_progres.dim_waktu ON CONFLICT (semester_key) DO NOTHING;

INSERT INTO dw_progres.dim_status_ta (kode_status, nama_status) VALUES
  ('DRAFT', 'Draft'), ('ACTIVE', 'Aktif'), ('COMPLETED', 'Selesai'), ('CANCELLED', 'Dibatalkan')
ON CONFLICT (kode_status) DO NOTHING;
INSERT INTO dw_penyelesaian.dim_status_ta SELECT * FROM dw_progres.dim_status_ta ON CONFLICT (kode_status) DO NOTHING;

-- Kategori durasi dalam semester (revisi dosen): 1 semester, 2 semester, GAGAL (>= 3 semester), MASIH_BERJALAN.
INSERT INTO dw_penyelesaian.dim_kategori_durasi (status_key, kategori_durasi, batas_bawah_semester, batas_atas_semester)
SELECT s.status_key, k.kategori, k.bawah, k.atas
FROM (VALUES ('1 semester', 1, 1, 'COMPLETED'), ('2 semester', 2, 2, 'COMPLETED'), ('GAGAL', 3, NULL, 'COMPLETED'),
             ('GAGAL', 3, NULL, 'ACTIVE'), ('MASIH_BERJALAN', 1, 2, 'ACTIVE')) AS k (kategori, bawah, atas, kode)
JOIN dw_penyelesaian.dim_status_ta s ON s.kode_status = k.kode
ON CONFLICT (status_key, kategori_durasi) DO NOTHING;

-- Hak akses role dw_etl / dw_reader (dibuat lewat dw/roles.sql). Satu baris agar runner tidak memecahnya.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dw_etl') THEN GRANT USAGE ON SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl; GRANT USAGE ON ALL SEQUENCES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dw_reader') THEN GRANT USAGE ON SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_reader; GRANT SELECT ON ALL TABLES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_reader; END IF; END $$;
