<p align="center">
  <img src="./apps/web/public/mark.svg" width="64" height="64" alt="" />
</p>

<h1 align="center">Karizmi</h1>

<p align="center">
  Platform ujian berbasis web untuk sekolah dan kampus, dikembangkan oleh Terakarsa.
</p>

<p align="center">
  <a href="#mulai-cepat">Mulai cepat</a> ·
  <a href="#coba-ujian-pertama">Akun simulasi</a> ·
  <a href="#postgresql-dengan-docker">PostgreSQL</a> ·
  <a href="#pemecahan-masalah">Pemecahan masalah</a>
</p>

Karizmi menghubungkan penyusunan soal, pelaksanaan ujian, dan peninjauan hasil dalam satu ruang kerja. Guru dapat memakai satu soal di beberapa bank. Setiap ujian menyimpan salinan soalnya sendiri agar perubahan di bank tidak mengubah ujian lama.

| Peran | Yang bisa dilakukan |
| --- | --- |
| Guru | Menulis soal dengan notasi matematika, mengatur peserta, melihat pratinjau, dan menilai jawaban. |
| Peserta | Memeriksa kesiapan perangkat, mengerjakan ujian, memantau status simpan, dan melihat tanda terima. |
| Pengawas | Memantau ruang yang ditugaskan, meninjau gangguan, dan membantu pemulihan sesi. |
| Admin sekolah | Mengelola kelas dan akun secara massal, mengatur kebijakan ujian, serta meninjau banding dan log audit. |

## Mulai cepat

Siapkan **Git**, **Node.js 24 atau lebih baru**, dan **npm**. Jalankan perintah berikut di terminal. Untuk percobaan pertama, biarkan berkas `.env` belum dibuat. API akan memakai PGlite, database lokal yang berjalan tanpa Docker.

```sh
git clone https://github.com/pre-nemo/karizmi.git
cd karizmi
npm ci
npm run build -w @karizmi/shared
npm run dev
```

Perintah terakhir menjalankan web dan API bersamaan. Biarkan terminal terbuka. Pada proses pertama, API membuat tabel dan mengisi data simulasi secara otomatis.

| Layanan | Alamat | Cara memeriksa |
| --- | --- | --- |
| Aplikasi | [localhost:5173](http://localhost:5173) | Halaman utama Karizmi muncul. |
| API | [localhost:4000/api/health](http://localhost:4000/api/health) | Respons JSON memuat `"status": "ok"`. |

Tekan **Ctrl+C** untuk berhenti. Untuk menjalankan kembali, cukup gunakan `npm run dev` dari root repositori. Data PGlite tersimpan di `apps/api/data/karizmi-dev/`.

> **Sudah punya `.env`?** API mengikuti `DATABASE_URL` yang sudah diatur. Periksa tujuan koneksi sebelum menjalankan migrasi atau mengisi data simulasi. Jangan menimpa konfigurasi lokal yang masih dipakai.

## Coba ujian pertama

1. Buka **Masuk** dan pilih **SMA Nusantara (Simulasi)**.
2. Buka **Akun uji simulasi** di bawah formulir untuk melihat ID, sandi, PIN, dan kode ruang. Menu ini hanya muncul dalam mode pengembangan.
3. Di tab **Guru & Staf**, masuk sebagai guru. Buka **Ujian** dan pilih sesi yang sudah diterbitkan. Jika jadwalnya sudah lewat, buat sesi baru dengan jadwal saat ini dan terbitkan.
4. Buka jendela privat agar sesi guru tetap aktif. Masuk melalui tab **Peserta** dengan akun dari sekolah yang sama. Pilih ujian, ikuti pemeriksaan perangkat, lalu mulai.
5. Dari jendela guru, buka **Pantau Ruang**. Setelah peserta mengumpulkan jawaban, periksa tanda terima di sisi peserta dan buka **Hasil** di sisi guru.

Untuk mencoba akun pengawas, guru atau admin perlu membuka **Ujian → Peserta → Atur pengawas**, memilih nama pengawas, lalu menyimpan penugasan.

## PostgreSQL dengan Docker

Gunakan jalur ini untuk menguji layanan PostgreSQL terpisah. Siapkan Docker dengan Compose dan jalankan `npm ci` serta build paket shared seperti pada langkah awal. Hentikan API sebelum mengganti database.

1. Jika belum ada `.env`, salin [`.env.example`](./.env.example) ke `.env` di root repositori.

   | Terminal | Perintah |
   | --- | --- |
   | PowerShell | `Copy-Item .env.example .env` |
   | macOS / Linux | `cp .env.example .env` |

2. Atur nilai berikut di `.env` **sebelum** membuat volume PostgreSQL. Ganti nilai dalam tanda kurung sudut. Gunakan dua sandi berbeda. Jika sandi mengandung karakter khusus URL, gunakan bentuk yang sudah di-encode pada bagian sandi di URL koneksi.

   ```dotenv
   POSTGRES_PORT=5433
   POSTGRES_ADMIN_PASSWORD=<sandi-admin>
   POSTGRES_APP_PASSWORD=<sandi-aplikasi>
   DATABASE_ADMIN_URL=postgresql://karizmi_admin:<sandi-admin>@127.0.0.1:5433/karizmi
   DATABASE_URL=postgresql://karizmi_app:<sandi-aplikasi>@127.0.0.1:5433/karizmi
   ```

   Docker Compose memetakan port **5433** di komputer ke **5432** di kontainer. Sesuaikan kedua URL karena templat awal memakai 5432. Peran aplikasi harus memiliki atribut `NOSUPERUSER` dan `NOBYPASSRLS`.

3. Jalankan database, lalu periksa statusnya.

   ```sh
   docker compose up -d postgres
   docker compose ps postgres
   ```

4. Setelah statusnya `healthy`, terapkan migrasi. Jalankan `db:seed` hanya pada database pengembangan yang memang ditujukan untuk simulasi.

   ```sh
   npm run db:migrate
   npm run db:seed
   npm run dev
   ```

Untuk menghentikan database tanpa menghapus volumenya, jalankan `docker compose stop postgres`. Peralihan dari PGlite ke PostgreSQL tidak memindahkan data secara otomatis.

## Pengembangan

Repositori ini menggunakan npm workspaces. Jalankan semua perintah dari root.

| Perintah | Kegunaan |
| --- | --- |
| `npm run dev:api` | Menjalankan API Fastify dengan pemuatan ulang saat kode berubah. |
| `npm run dev:web` | Menjalankan React melalui Vite. Permintaan `/api` diteruskan ke API lokal. |
| `npm run build -w @karizmi/shared` | Memperbarui hasil kompilasi shared setelah mengubah skema, tipe, atau logika bersama. |
| `npm run typecheck` | Memeriksa tipe TypeScript di semua workspace. |
| `npm run build` | Mengompilasi shared, API, lalu web. |
| `npm run start -w @karizmi/api` | Menjalankan API hasil build. Berkas web di `apps/web/dist` perlu disajikan terpisah. |

| Direktori | Isi |
| --- | --- |
| [apps/web](./apps/web) | Antarmuka React, komponen shadcn/ui, dan penyimpanan jawaban lokal. |
| [apps/api](./apps/api) | Autentikasi, API ujian, penilaian, dan pemantauan melalui WebSocket. |
| [apps/api/migrations](./apps/api/migrations) | Skema PostgreSQL dan kebijakan isolasi data per institusi. |
| [packages/shared](./packages/shared) | Kontrak data, validasi, pemrosesan soal, dan klasifikasi sinyal browser. |

## Pemecahan masalah

| Gejala | Langkah pemeriksaan |
| --- | --- |
| Modul `@karizmi/shared` tidak ditemukan | Jalankan `npm run build -w @karizmi/shared`, lalu mulai ulang server pengembangan. |
| Daftar sekolah kosong | Periksa endpoint health dan tujuan `DATABASE_URL`. Pada PostgreSQL pengembangan baru, pastikan migrasi dan seed sudah selesai. |
| API menolak peran database | Gunakan `karizmi_app` untuk `DATABASE_URL`. Simpan koneksi admin di `DATABASE_ADMIN_URL`. |
| Port 4000 sudah dipakai | Ubah `PORT` di `.env` dan set variabel lingkungan `API_PROXY_TARGET` ke alamat API baru di terminal yang menjalankan Vite. |
| Peserta diminta memindahkan perangkat | Di **Pantau Ruang**, pilih ujian dan peserta. Pilih **Tindakan → Pindah perangkat**, isi alasan, lalu klik **Terapkan**. Minta peserta masuk kembali. |

## CI/CD

[GitHub Actions](.github/workflows/ci.yml) menjalankan pemeriksaan pada pull request, push ke `main`, dan **Run workflow**. Tag seperti `v1.5.1` menjalankan pemeriksaan yang sama sebelum mengirim kedua image ke GitHub Container Registry (GHCR). Hanya job rilis yang mendapat izin `packages: write`. Batasi pembuatan tag rilis ke pengelola repositori.

Jalankan pemeriksaan yang sama dari root dengan Docker, Bash dan OpenSSL. Di Windows, gunakan Git Bash dengan Docker Desktop dalam mode Linux.

```bash
bash ci/verify.sh
```

Skrip membangun web dan API dengan Node.js 24, menjalankan TypeScript, lalu menerapkan migrasi dan data simulasi ke PostgreSQL 17 sementara. Pemeriksaan mencakup isolasi baca dua sekolah dengan nomor siswa yang sama, akses anonim ke audit, kesehatan API melalui Caddy, serta pemuatan JavaScript dan CSS. Suite lokal yang diabaikan Git tetap dijalankan terpisah.

### Menjalankan rilis di server

Publikasi image tidak mengubah server. GHCR menyimpan `ghcr.io/pre-nemo/karizmi-api` dan `ghcr.io/pre-nemo/karizmi-web` dengan tag versi dan `sha-<commit>`. Untuk paket privat, masuk ke GHCR di server dengan akses baca.

1. Salin [compose.release.yml](compose.release.yml) ke server. Siapkan PostgreSQL dengan peran `karizmi_app` dan cadangan yang dapat dipulihkan.
2. Buat `.env.release` di samping berkas Compose. Isi `KARIZMI_VERSION` dengan tag yang sudah terbit, `DATABASE_URL` dengan koneksi aplikasi yang dapat dijangkau kontainer, serta `APP_ORIGIN` dan `API_PUBLIC_URL` dengan alamat HTTPS publik. Gunakan nilai acak berbeda minimal 32 karakter untuk `SESSION_SECRET`, `CSRF_SECRET` dan `MFA_ENCRYPTION_KEY`. Atur `METRICS_TOKEN` atau `METRICS_ENABLED=false`. Batasi izin baca berkas ini.
3. Sediakan `DATABASE_ADMIN_URL` lewat pengelola rahasia hanya untuk perintah migrasi. Jalankan langkah berikut di Bash dan hentikan jika ada kegagalan.

```bash
release() { docker compose --env-file .env.release -f compose.release.yml "$@"; }
(
  export DATABASE_ADMIN_URL="${DATABASE_ADMIN_URL:?Koneksi migrasi diperlukan}"
  release pull &&
  release run --rm --no-deps -e DATABASE_ADMIN_URL api node dist/db/migrate.js &&
  release up -d --wait &&
  curl -fsS http://127.0.0.1:8080/api/health
)
```

Arahkan reverse proxy HTTPS server ke `127.0.0.1:8080`. Unggahan berada di volume `uploads`. Jangan jalankan seed simulasi di produksi.

**Rollback** — Jika skema masih kompatibel, kembalikan `KARIZMI_VERSION` ke tag sebelumnya lalu jalankan `release pull && release up -d --wait`. Periksa kembali endpoint kesehatan. Penggantian image tidak membatalkan migrasi database.

## Batas penggunaan

Gunakan data sintetis selama pengembangan. Jangan memasukkan `.env`, data peserta, atau unggahan lokal ke Git. Sebelum menerapkan aplikasi di sekolah, siapkan HTTPS, rahasia sesi dan MFA yang berbeda, cookie aman, serta token metrik jika metrik diaktifkan.

Browser dapat melaporkan kehilangan fokus atau keluarnya peserta dari layar penuh. Sinyal tersebut tidak menunjukkan aplikasi lain yang dibuka dan tidak membuktikan kecurangan. Pengawas perlu meninjau konteks kejadian sebelum mengambil keputusan.
