-- Role terpisah untuk thesistrack_dw (Laporan 6: extract read-only; 6.2: akses identitas dibatasi).
-- Jalankan SEKALI sebagai owner database di Neon SQL Editor, setelah `npm run dw:init`.
-- Ganti <PASSWORD_...> dengan password kuat; jangan commit password asli.

CREATE ROLE dw_etl LOGIN PASSWORD '<PASSWORD_ETL>';
CREATE ROLE dw_reader LOGIN PASSWORD '<PASSWORD_READER>';

-- ETL: tulis ke ketiga data mart dan log.
GRANT CONNECT ON DATABASE thesistrack_dw TO dw_etl, dw_reader;
GRANT USAGE ON SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl, dw_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_etl;

-- Dashboard: hanya baca.
GRANT SELECT ON ALL TABLES IN SCHEMA dw_progres, dw_bimbingan, dw_penyelesaian, public TO dw_reader;

-- ETL membaca OLTP. Paling aman: role read-only terpisah di database operasional, lalu
-- DATABASE_URL untuk route cron tetap memakai koneksi aplikasi (sudah ada), karena ETL hanya SELECT ke OLTP.
