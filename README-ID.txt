EZYY SAVING — TAHAP 2 (BACKEND + DATABASE JSON)

PENTING:
- Ini masih aplikasi pencatatan SALDO VIRTUAL. Tidak menerima, menyimpan, atau mencairkan uang sungguhan.
- Database disimpan di folder data/database.json pada server.
- Jangan gunakan password utama atau data pribadi asli.
- Jangan publikasikan ke internet sebelum audit keamanan, HTTPS, backup, dan konfigurasi produksi.
- Untuk dana sungguhan dibutuhkan struktur hukum, mitra keuangan berizin, serta persetujuan penyedia pembayaran/regulator sesuai model bisnis.

MENJALANKAN DI ANDROID (Termux):
1. Pasang Node.js di Termux: pkg update && pkg install nodejs
2. Ekstrak ZIP ini ke folder, lalu masuk ke folder ezzy-saving-tahap-2.
3. Jalankan: npm install
4. Buat secret acak (contoh): node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
5. Salin hasilnya, lalu jalankan:
   SESSION_SECRET='TEMPEL_HASIL_SECRET_DI_SINI' npm start
6. Buka Chrome: http://127.0.0.1:3000

CATATAN:
- Jangan bagikan SESSION_SECRET.
- Saat server dihentikan, situs lokal tidak bisa diakses sampai server dijalankan lagi.
- Untuk penggunaan publik, deploy di hosting Node.js dengan HTTPS dan persistent storage.
- File database.json berisi akun dan data sensitif; jangan unggah atau bagikan.
