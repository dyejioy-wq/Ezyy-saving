EZYY SAVING — FILE PERBAIKAN CLOUDFLARE WORKERS

File tambahan:
- worker.js: backend API yang kompatibel dengan Cloudflare Workers.
- wrangler.jsonc: konfigurasi deploy dan asset website.
- migrations/0001_initial.sql: struktur database Cloudflare D1.

PENTING:
1. Aplikasi ini masih pencatatan SALDO VIRTUAL. Tombol setor/tarik belum memindahkan uang sungguhan.
2. Jangan mengunggah database.json lama, password, SESSION_SECRET, atau kredensial pribadi ke repositori publik.
3. Database D1 baru akan kosong. Akun lama dari server Termux tidak otomatis ikut pindah; buat akun ulang setelah deploy.
4. Jangan pasang integrasi pembayaran uang sungguhan sebelum audit keamanan, prosedur KYC/AML, persyaratan hukum, dan persetujuan mitra pembayaran diselesaikan.

CARA SETUP DI CLOUDFLARE

A. Buat database D1
1. Buka Cloudflare Dashboard: Workers & Pages > D1 SQL Database.
2. Buat database bernama: ezyy-saving-db
3. Salin Database ID dari halaman database.
4. Buka wrangler.jsonc, ganti nilai database_id:
   GANTI_DENGAN_DATABASE_ID_D1_KAMU
   dengan Database ID milikmu.

B. Jalankan migrasi SQL
1. Buka database D1 > Console.
2. Buka file migrations/0001_initial.sql.
3. Salin seluruh isinya ke D1 Console lalu jalankan.

C. Atur secret
Di Cloudflare Dashboard, buka Worker ezyy-saving > Settings > Variables and Secrets.
Tambahkan secret:
- Nama: SESSION_SECRET
- Nilai: string acak minimal 32 karakter (disarankan 64 karakter atau lebih).
Jangan bagikan nilai secret ini.

D. Upload/deploy
Opsi yang disarankan adalah deploy menggunakan Wrangler dari komputer/Termux:
1. Letakkan file worker.js, wrangler.jsonc, folder public/, dan folder migrations/ dalam satu folder proyek.
2. Jalankan `npm install -D wrangler`.
3. Login: `npx wrangler login`.
4. Jalankan migrasi (jika belum dilakukan melalui D1 Console):
   `npx wrangler d1 migrations apply ezyy-saving-db --remote`
5. Deploy:
   `npx wrangler deploy`

Jika migrasi sudah dijalankan manual lewat D1 Console, pastikan migrasi tidak dijalankan dua kali secara manual. Untuk alur Wrangler, sebaiknya gunakan perintah migrations apply dan jangan jalankan SQL yang sama lagi.

E. Uji setelah deploy
- Buka https://NAMA-WORKER.workers.dev/api/health
  Harus muncul JSON: {"ok":true,"service":"EZYY SAVING API"}
- Buka halaman utama, buat akun baru dengan username 3–24 karakter dan password minimal 10 karakter.
- Login, coba atur target, lalu coba transaksi virtual.

CATATAN MIGRASI
File public/index.html asli tetap dipakai. Tampilan login pada HTML saat ini memberi petunjuk password minimal 4 karakter, sedangkan backend aman ini mensyaratkan minimal 10 karakter. Ubah teks petunjuk dan atribut minlength menjadi 10 agar sesuai.

PERSISTENSI
Data pengguna, sesi, dan transaksi dicatat di D1, bukan filesystem Worker. D1 adalah database online; aktifkan backup/ekspor berkala dan batasi akses dashboard Cloudflare.
