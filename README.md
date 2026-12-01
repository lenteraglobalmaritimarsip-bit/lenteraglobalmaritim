# MARITIMPORT — SHIPPING AGENCY WORK PORTAL

Portal kerja Shipping Agency berbasis React + TypeScript + Vite.

## Alur utama

START → SALES / INQUIRY → QUOTATION (EPDA) → MANAGER APPROVAL → OPERATIONS / FDA → PRINCIPAL INVOICE → CLOSING

**Aturan utama:** 1 Job / Vessel Call = 1 Job ID. Nomor baru mencantumkan branch dan tahun, contoh `VC-JKT-2026-0001`; nomor lama tetap berlaku untuk riwayat.

Inquiry yang belum masuk approval dapat dikoreksi oleh Sales dari cabang pembuatnya dengan alasan wajib; Job ID tetap. Job yang tidak dapat dipakai lagi dibatalkan sebagai VOID, bukan dihapus, sehingga nomor, data, alasan, waktu, dan pembatalnya tetap menjadi riwayat audit. Registry nomor Job menyimpan semua nomor yang pernah diterbitkan agar tidak digunakan kembali. Untuk database yang sudah berjalan, terapkan migrasi `database/migrations/20261017_add_vessel_call_void_fields.sql` dan `database/migrations/20261017_add_job_call_number_registry.sql`.

Menu **Sales > Quotes > Buat PDA** menyediakan form PDA Crew dengan nomor otomatis berformat `xxxx/PDA-LGM-ttt/mm/yyyy` (`ttt` mengikuti branch user aktif). Urutan nomor dimulai dari `0001` setiap tahun untuk masing-masing branch. Data header, rincian item, dan isian item yang belum ditambahkan disimpan otomatis ke MariaDB saat entry; draft dimuat kembali saat form dibuka untuk job yang sama.

Nomor EPDA, FDA, PDA, FPDA, Job/Inquiry, payment request, dan payment voucher menyertakan kode branch serta memiliki penomoran branch masing-masing. Master branch menggunakan ID internal tetap dan kode untuk nomor dokumen: 001/JKT/Jakarta, 002/BJM/Banjarmasin, 003/SBY/Surabaya, 004/MKS/Makassar, 005/SRG/Semarang, dan 006/BTM/Batam. ID tidak berubah atau dipakai ulang; kode branch tidak diubah tanpa migrasi terkontrol karena sudah tercetak dalam nomor dokumen. Approval Manager OPS tetap satu approval per Job dan hanya dapat diproses oleh Manager pada branch Job tersebut. Untuk database lama, jalankan `database/migrations/20261024_add_branch_finance_scope.sql`, kemudian `database/migrations/20261024_add_branch_master.sql`. Nilai lama yang tidak cocok dengan kode atau nama di master perlu dipetakan oleh Admin. Rekening lama yang pemilik branch-nya tidak dapat disimpulkan tetap perlu ditetapkan di Admin > Bank Account. Saldo kas, rekening yang tersedia, dan rekap Finance dipisahkan menurut branch user.

Untuk koreksi Payment Voucher yang sudah dibayar, Finance dapat membuka **Error Correction** dari History Payable. Aksi ini wajib mencatat alasan dan rekening tujuan yang sudah diperbaiki, mempertahankan pembayaran dan nomor PV lama di riwayat, lalu mengembalikan request ke Accounts Payable. Pembayaran koreksi mendapat nomor PV baru; riwayat pembayaran lama dan baru tetap masuk ke laporan kas/keuangan. Satu voucher hanya dapat menjalani satu Error Correction. Sebelum memakai fitur pada database lama, terapkan `database/migrations/20261023_add_payment_voucher_error_correction.sql`.

Koreksi tanggal dokumen cetak dan/atau Bank Charge Payment Batch diajukan Finance melalui tombol **Koreksi** dan harus disetujui semua pejabat yang ditunjuk pada voucher dalam batch. Koreksi tanggal hanya mengubah cetakan, bukan tanggal transaksi. Bank Charge yang disetujui memperbarui batch yang sama, saldo kas, rekap Finance, bukti cetak, dan sumber Accounting; voucher tetap PAID dan tidak dibuat pembayaran baru. Sumber Bank Charge Accounting menggunakan satu kunci jurnal per batch. Jika sudah ada draft atau jurnal untuk sumber tersebut, selesaikan koreksi jurnal di Accounting terlebih dahulu. Pada database lama, terapkan `database/migrations/20261201_add_payment_batch_print_corrections.sql` dan `database/migrations/20261202_add_payment_batch_bank_charge_exchange_rate.sql` sebelum menggunakan fitur.

Pembayaran Accounts Payable hanya dapat diproses dari rekening dengan mata uang yang sama dengan voucher. Atur currency setiap rekening di Master Bank Account. Untuk database lama, jalankan `database/migrations/20261023_add_bank_account_currency.sql` sebelum deployment; migrasi ini menetapkan rekening Mandiri `1200055755990` sebagai USD dan rekening Mandiri `1200055755883` serta BNI `2824121209` sebagai IDR.

Admin dapat membuat koreksi bertanda plus/minus melalui **Master Data → Penyesuaian Saldo Kas**. Koreksi berlaku pada saldo awal sejak tanggal efektif (minimal 22 Oktober 2026) dan tidak mengubah tanggal sebelumnya. Catatan tersimpan permanen bersama rekening, currency, alasan, Admin pembuat, dan waktu; catatan tidak dapat diedit atau dihapus. Database lama harus menjalankan `database/migrations/20261023_add_cash_balance_adjustments.sql` sebelum fitur dirilis.

Chart of Accounts tetap tersedia di **Admin → Master Data → Chart of Accounts** dan datanya dipertahankan. Role Finance kembali menggunakan alur pembayaran dan penerimaan sebelum jurnal COA: proses AP tidak memerlukan mapping COA rekening atau jurnal, dan input AR tidak memerlukan baris jurnal. Penerimaan baru mendapat nomor bukti `RV{BRANCH}-{URUT}-{MMYY}` secara terpisah dari Payment Voucher `PV`; data penerimaan lama tetap tanpa nomor. Role **ACCOUNTING** adalah workspace pusat tanpa branch user khusus; ia melihat transaksi AP yang sudah dibayar dan AR yang sudah diterima dari seluruh branch, lalu menyusun draft/post jurnal COA terpisah yang tertaut ke transaksi sumber. Menu **Manajemen Aset** menampilkan register seluruh branch, impor 48 aset legacy dari `lgm_assets.sql`, estimasi penyusutan garis lurus, dan input aset baru dengan COA opsional. Posting jurnal memvalidasi debit = kredit, menghasilkan nomor jurnal per branch/tahun, dan mencatat audit; jurnal posted tidak dapat diubah. Untuk database lama, jalankan `20261029_add_accounting_role_and_journals.sql`, `20261030_add_receivable_voucher_numbers.sql`, lalu `20261031_add_accounting_assets.sql` dari folder migrations setelah master branch dan COA tersedia. Migrasi jurnal Finance `20261026` sampai `20261028` tetap tidak diperlukan untuk transaksi AP/AR Finance. Jika tabel/data lama sudah ada, jangan dihapus.

Role **DIRECTOR (Direktur)** adalah role pusat lintas branch yang dapat membaca dashboard keuangan, register aset, jurnal posted, Neraca, Laba Rugi, monitoring Vessel Call, log aktivitas, dan **Monitoring JOB Invoice**. Menu Monitoring JOB Invoice juga tersedia untuk Manager OPS setelah Management Vessel. Keduanya menampilkan FDA yang telah disetujui, termasuk histori job closed; nilai tagihan dan penerimaan dikonversi ke IDR, uang muka ditampilkan tersendiri, sisa tagihan mengurangi seluruh penerimaan FDA (tidak termasuk FPDA), dan status Lunas ditentukan dari saldo sisa nol. Umur tagihan dihitung dari tanggal approval FDA sampai saldo lunas atau sampai hari ini jika masih ada saldo. Menu bersifat baca-saja dan tidak memerlukan migrasi database. Direktur juga dapat menyetujui atau menolak Payment Voucher yang secara khusus ditujukan kepada akun tersebut; di luar keputusan voucher ini role Direktur tetap tidak dapat mengubah application state, jurnal, atau aset. Untuk database lama, jalankan `database/migrations/20261034_add_director_role.sql`; pada instalasi baru role sudah ada di `database/schema.sql`. Admin dapat menambahkan user Direktur tanpa memilih branch.

Email corporate dapat digunakan oleh beberapa user. Login hanya menggunakan username yang unik. Pada database lama, jalankan `database/migrations/20261039_allow_shared_user_emails.sql` sebelum deployment agar email tidak lagi dibatasi unik.

Rekap Keuangan menampilkan rekening perusahaan yang benar-benar menerima atau mengirim dana. Input penerimaan Principal dan konfirmasi refund meminta rekening perusahaan yang digunakan; transaksi lama tanpa snapshot rekening ditampilkan sebagai tidak tersedia. Untuk database lama, jalankan `database/migrations/20261040_add_principal_receipt_bank_accounts.sql` sebelum deployment.

Penerimaan invoice FPDA melalui Accounts Receivable hanya dicatat sebagai **Advance Payment**; form tidak menyediakan pilihan pembayaran invoice untuk FPDA. Riwayatnya ditampilkan pada form FPDA dan invoice FPDA di Finance; total advance dan sisa tagihan setelah advance ikut dicantumkan saat invoice dicetak atau disimpan sebagai PDF.

Pada **Finance → Accounts Receivable → Input Receivable**, Bank Charge mencatat biaya transfer dengan mata uang sesuai rekening penerima. Nilai IDR/USD Amount tetap dana yang benar-benar masuk ke rekening; Bank Charge ditambahkan pada nilai pelunasan Principal agar pembayaran dapat melunasi invoice/advance sesuai tagihan, tanpa menambah saldo kas aktual. Untuk database lama, backup lalu jalankan `database/migrations/20261124_add_receivable_bank_charge.sql` sebelum deploy API/frontend terbaru.

Pada menu **Finance → Request Payment → Created Payment**, kotak **Sign to approval** mengirim voucher ke satu user Manager OPS dari branch yang sama atau user DIRECTOR aktif. Setiap voucher hanya dapat diproses oleh user approver yang dipilih. Untuk database lama, jalankan `database/migrations/20261037_add_payment_voucher_approval_targets.sql` sebelum deployment.

Menu **Finance → Accounts Payable → Payment Batch** menggabungkan satu atau lebih Payment Voucher yang sudah disetujui dan belum dibayar menjadi satu transfer dengan satu nomor PV untuk seluruh batch; nomor PB tidak digunakan dan tidak dibuatkan PV tersendiri untuk setiap payable. Urutan PV otomatis kembali ke `0001` setiap berganti bulan, dihitung per branch dengan format `PV{BRANCH}-{URUT}-{MMYY}`. Nomor request dan alokasi penuh tiap voucher ditampilkan dalam satu tabel rincian cetak gabungan. Riwayat batch menyimpan rekening sumber, tanggal, referensi, bukti transfer, dan alokasi penuh per voucher. Batch lama tidak diubah; bila batch lama masih memiliki nomor PB, tampilan dapat memakai PV pertama pada alokasinya sebagai referensi, sementara seluruh nomor PV yang sudah tercatat tetap dihitung agar tidak terpakai ulang dalam bulan yang sama. Voucher dalam satu batch harus memiliki vendor, rekening tujuan, dan mata uang yang sama. Finance JKT dapat membayar voucher lintas branch hanya melalui Payment Batch; Finance branch lain tetap terbatas pada voucher branch sendiri. Bank Charge biaya transfer dicatat terpisah dari nilai voucher dan menambah debit rekening sumber. Untuk database lama, backup lalu jalankan `20261124_add_payment_batches.sql` jika tabel belum ada, kemudian `20261124_add_payment_batch_bank_charge.sql`. Jika tabel sudah ada, cukup jalankan migrasi Bank Charge sebelum deploy API/frontend terbaru. Instalasi baru mendapatkan kolom dari `database/schema.sql`.

## Standar pesan informasi

Pesan informasi, status, peringatan, dan validasi di semua role menggunakan gaya terpusat di `src/index.css`: panel biru muda, border biru, teks gelap, font Inter/system, ukuran 14 px, dan radius 8 px. Gunakan `role="status"` untuk pembaruan non-kritis dan `role="alert"` untuk kesalahan/validasi agar gaya dan aksesibilitas tetap konsisten. Notifikasi login menampilkan nama lengkap pemegang user dan menggunakan standar yang sama di seluruh role. Jangan menimpa warnanya dengan kelas role-specific.

## Cara menjalankan di Windows + VS Code

### 1. Install Node.js
Gunakan Node.js versi LTS.

### 2. Extract ZIP
Klik kanan file ZIP → **Extract All**. Jangan membuka file JSX/TSX satu per satu dari ZIP.

### 3. Buka folder di VS Code
VS Code → **File → Open Folder** → pilih folder yang berisi `package.json`.

### 4. Buka Terminal
Di VS Code pilih **Terminal → New Terminal**.

Pastikan terminal berada di folder project. Cek:

```powershell
npm -v
node -v
```

### 5. Install dependency
Jalankan satu kali:

```powershell
npm install
```

### 6. Jalankan portal

```powershell
npm run dev
```

Kemudian buka alamat yang ditampilkan Vite, biasanya:

`http://localhost:3000`

### 7. Menghentikan portal
Di terminal tekan `Ctrl + C`.

## Jika ingin menjalankan lagi
Tidak perlu `npm install` setiap kali. Cukup:

```powershell
npm run dev
```

## Jika muncul error dependency
Hapus folder `node_modules` dan file `package-lock.json`, lalu:

```powershell
npm install
npm run dev
```

## Catatan data
Data aplikasi disimpan di **MariaDB melalui PHP API** (`api/`). Browser tidak menyimpan data aplikasi (hanya cookie sesi HttpOnly).
Setup database, akun admin pertama, dan migrasi: lihat [api/README.md](api/README.md). Skema lengkap ada di `database/schema.sql`;
database lama cukup menjalankan file yang diperlukan di `database/migrations/` sesuai skema versi database. Untuk database yang sudah berjalan, jalankan `database/migrations/20261019_add_fix_tariff_port_name.sql` agar nama port pada Fix Tariff tersimpan dan dapat dipakai saat memuat tarif riwayat EPDA.

## Struktur modul
- Dashboard
- Sales / Inquiry
- Quotation — EPDA
- Manager Approval
- Operations / FDA
- Actual Cost
- AP / AR
- Principal Invoice
- Closing
- Master Data
- Job Hierarchy / Job Detail

Master Vessel mencatat nama kapal, IMO Number, Flag, tipe, dan ukuran kapal; kolom Call Sign telah dihapus dari form lintas role dan struktur data. Untuk database lama, backup lalu jalankan `database/migrations/20261110_remove_vessel_call_sign.sql` sebelum mengunggah API dan frontend terbaru. Migrasi ini menghapus kolom `vessels.call_sign` beserta data di dalamnya.

## Struktur Job
Semua transaksi ditautkan ke Job/Vessel Call ID yang sama:

`VC-2026-0098`

├── Inquiry
├── Quotation
│   └── EPDA
├── Manager Approval
├── Operations / FDA
│   ├── Operational Data
│   ├── Actual Cost
│   └── AP / AR Monitoring
├── Principal Invoice
└── Closing


## UI Update
The portal now opens in the SALES workspace with a light enterprise dashboard inspired by the provided LGM Keagenan reference: blue top header, navy left navigation, KPI cards, inquiry/quotation panels, active vessel calls and quick actions. Other modules retain their functions and are visually skinned to the same light workspace.

## Payroll / Slip Gaji

Role **HR Administrasi** dan **Finance** dapat mengunggah rekap payroll melalui menu **Payroll / Slip Gaji**.

### Format dan proses unggah

- Gunakan file Excel `.xlsx` atau `.xls` yang memiliki baris header dengan kolom `NOMOR PEKERJA` dan `NAMA`. Header `NIK` masih diterima sebagai alias untuk workbook lama.
- Isi kolom payroll lain menggunakan header pada workbook, contohnya `GAJI POKOK`, `GAJI BRUTO`, `TOTAL POTONGAN`, `TAKE HOME PAY`, `SLIP NO`, `PERIODE`, dan kolom absensi.
- Pilih bulan pada **Periode gaji** sebelum menyimpan. Bulan yang dipilih di form menjadi periode batch di database; nilai `PERIODE` pada workbook disimpan sebagai rincian slip dan tidak mengganti periode batch.
- Periksa preview dan jumlah pekerja, lalu pilih **Simpan draft** atau **Finalisasi**. Nomor pekerja tidak wajib sudah tercatat di master HR saat mengunggah. Nomor pekerja yang sama lebih dari sekali dalam satu workbook ditolak.
- Setiap periode hanya memiliki satu batch. Untuk mengunggah ulang periode yang sudah tersimpan, gunakan **Hapus & unggah ulang** pada riwayat payroll, konfirmasi dengan mengetik periode, lalu unggah workbook kembali. Penghapusan permanen menghapus slip dan PDF periode tersebut, tetapi tidak menghapus batch dari periode lain. Aksi penghapusan dicatat di audit log.
- Slip PDF format A4 portrait tersedia untuk batch berstatus **FINAL**. Akses pekerja dicocokkan berdasarkan nomor pekerja pada akun HR dan kolom `NOMOR PEKERJA` di slip. PDF memakai tanda tangan Finance dari `public/TTD_FINANCE.png`.

### Database dan deployment

- Tabel `payroll_slips` menyimpan kolom payroll dengan nama header Excel, termasuk `NOMOR PEKERJA`. Tabel batch menggunakan periode format `YYYY-MM`.
- Pada instalasi baru, gunakan tabel payroll di `database/schema.sql`.
- Untuk database lama dengan kolom payroll snake_case, backup database terlebih dahulu. Jika detail payroll belum lengkap, jalankan `database/migrations/20261107_add_payroll_slip_details.sql` sesuai kondisi kolom, kemudian jalankan `database/migrations/20261107_rename_payroll_columns_to_excel_headers.sql` satu kali.
- Sebelum migrasi, periksa `SHOW COLUMNS FROM payroll_slips;`. Migrasi rename hanya untuk tabel yang masih memiliki kolom lama seperti `employee_number`, `employee_name`, dan `slip_number`. Jika `NOMOR PEKERJA` sudah ada, migrasi rename sudah selesai—jangan jalankan lagi. Migrasi mengubah nama kolom dan mempertahankan data, tetapi merupakan migrasi satu kali dan tidak aman untuk diulang.
- Jika migrasi berhenti dengan error di tengah jalan, jangan jalankan ulang seluruh file. Periksa kolom aktual dengan `SHOW COLUMNS FROM payroll_slips;` dan sesuaikan migrasi berdasarkan kondisi tabel.
- Setelah perubahan aplikasi, unggah frontend hasil `npm run build` (isi folder `dist`) dan file API `api/payroll.php` ke hosting. Notice dari phpMyAdmin yang menyebut `vendor/phpmyadmin/...` adalah peringatan UI phpMyAdmin, bukan pesan dari endpoint payroll.

## Login & Active User
Login memakai akun di tabel `users` (PHP session + CSRF). Sesi aktif dipertahankan saat halaman yang sama dimuat ulang, tetapi tab baru setelah tab aplikasi ditutup meminta login kembali untuk semua role. Akun admin pertama dibuat lewat `api/create_admin.php`
(password acak 8 digit dicetak satu kali); akun role lain dibuat di **Admin > Users**. Role **HR Administrasi** mengelola administrasi pekerja lintas cabang (biodata, kontrak/status, dokumen, riwayat, kehadiran, dan persetujuan cuti/perubahan profil). Menu **Absensi Kehadiran** menyediakan rekap berdasarkan tahun/bulan/semua data, branch, atau nama pekerja, serta unduhan Excel. Role HR Administrasi adalah role pusat tanpa branch akun.

Role **Pekerja** hanya dapat melihat profil/dokumennya sendiri, mengajukan cuti/izin, meminta perubahan profil untuk disetujui HR, dan mencatat empat jenis absensi dengan menahan tombol 2,5 detik. Lokasi hanya diambil saat pekerja mengirim absensi setelah memberikan izin lokasi perangkat; aplikasi tidak melacak lokasi terus-menerus. Absensi memerlukan HTTPS dan izin lokasi browser/Android. Pada database lama, backup lalu jalankan `database/migrations/20261106_add_hr_worker_roles.sql` lalu `database/migrations/20261107_add_hr_attendance_events.sql` sebelum deployment atau membuat akun role baru. Jika migrasi role HR 20261106 sudah dijalankan sebelumnya, cukup jalankan migrasi 20261107. Migrasi menambah tabel/kolom HR tanpa menghapus data lama. Buat akun pekerja di Admin > Users dengan branch yang sesuai; HR Administrasi adalah role pusat tanpa branch akun.

Semua kolom data identitas dan pekerjaan pada form administrasi pekerja HR wajib diisi; kolom yang belum lengkap ditandai bintang merah dan form mengarahkan pengguna ke isian pertama yang perlu dilengkapi. Data **BPJS Tenaga Kerja**, **BPJS Kesehatan**, dan **Agama** tersimpan dan ikut dalam unduhan Excel Data Pekerja. Pilihan agama adalah Islam, Kristen Protestan, Katolik, Hindu, Buddha, dan Konghucu. Untuk database lama, backup lalu jalankan migrasi `database/migrations/20261109_add_hr_employee_religion.sql` satu kali sebelum mengunggah file API dan frontend terbaru. Instalasi baru sudah memiliki kolom tersebut di `database/schema.sql`.

Menu pekerja **Surat Permohonan** mendukung Cuti Tahunan, Perjalanan Dinas, Sakit, Izin Pribadi, dan Izin Lainnya. Lama hari dihitung otomatis (hari kerja untuk cuti tahunan/izin pribadi/izin lainnya; hari kalender untuk perjalanan dinas/sakit). Form surat menggunakan Arial 12 px; kota tujuan wajib untuk cuti tahunan/perjalanan dinas, dan pilihan kendaraan wajib untuk perjalanan dinas. Surat PDF memuat biodata pekerja, rincian, dan redaksi sesuai kategori. Untuk database lama, backup lalu jalankan `database/migrations/20261107_extend_hr_leave_requests.sql` satu kali sebelum mengunggah API dan frontend. Kolom durasi lama dibiarkan NULL agar riwayat permohonan yang sudah ada tetap tampil dengan hitungan tanggal; status dan kategori historis tetap dipertahankan.

PDF surat permohonan menyertakan QR verifikasi yang mengarah ke halaman publik portal. Kode verifikasi memakai ID acak kriptografis pada permohonan; endpoint publik hanya menampilkan nama karyawan, jenis permohonan, tanggal permohonan, rentang tanggal, dan status (tanpa alasan, NIK, atau data kontak). Halaman verifikasi tidak memerlukan login dan respons API tidak disimpan di cache. Fitur ini tidak memerlukan migrasi database; deploy `api/hr.php` dan folder `dist`.

## Aplikasi Android

Source Android Studio berada di folder `android/` dan memakai Capacitor sebagai wrapper portal web. Aplikasi membuka hanya `https://lenteraglobalmaritim.agency`; aplikasi memerlukan internet. Android WebView meneruskan unduhan URL HTTPS milik portal ke Download Manager, menyimpan hasil PDF/Excel yang dibuat browser ke folder Downloads, membuka PDF dan gambar dengan aplikasi perangkat, serta mengirim dokumen cetak ke dialog Print Android. Jalur cetak ini dipakai oleh dokumen Sales, FDA, Finance, Akunting, Manager Ops, dan Direksi.

Login biometrik memakai kunci EC P-256 yang dibuat Android Keystore dan mewajibkan biometrik kuat setiap kali kunci dipakai. Private key tidak diekspor dan password tidak disimpan di perangkat. Server mengeluarkan tantangan acak satu kali yang kedaluwarsa dalam dua menit; API memverifikasi tanda tangan dan menerbitkan PHP session biasa. Pengguna mengaktifkan biometrik secara sukarela pada form login setelah login password. Perubahan biometrik/perangkat dapat mengharuskan login password untuk mendaftar ulang.

### Membuka dan build project

1. Pastikan Android Studio, Android SDK, JDK 17, dan Node.js tersedia.
2. Pada database live, backup lalu jalankan `database/migrations/20261107_add_biometric_login.sql` satu kali.
3. Unggah `api/auth.php` ke hosting.
4. Jalankan `npm install`, lalu `npm run android:sync`.
5. Buka Android Studio dengan `npm run android:open`, tunggu Gradle Sync, lalu pilih **Build > Build Bundle(s) / APK(s) > Build APK(s)**.

`capacitor.config.ts` memuat URL portal produksi dan domain navigasi tepercaya. Jangan menambahkan domain yang tidak dikuasai ke `allowNavigation`; native bridge hanya boleh tersedia pada portal resmi. Simpan keystore penandatanganan aplikasi Android di luar repository dan buat backup aman. Untuk menguji biometrik diperlukan perangkat Android dengan screen lock dan biometrik kuat yang sudah terdaftar. Backup Android aplikasi dinonaktifkan agar preferensi identitas perangkat tidak dipulihkan ke perangkat lain.
User aktif tampil di header dan dapat logout.
PROJECT INI SUDAHH LIVE DI HOSTINGER https://lenteraglobalmaritim.agency/

## Login Info News
Info News pada halaman login dikelola oleh role **Admin** melalui menu **Info News**. Data menggunakan tabel `news_items`; hanya item aktif yang berada dalam rentang tanggal tampil untuk pengguna yang belum login. Admin dapat mengatur teks, tautan, atau gambar, serta jadwal tampil.

TAMBAH DATA VESSEL DI INQUIRY DAN MENGUPDATE DATABASE DAN MASTERDATA

PERUBAHAN TAMPILAN INFORMASI INQUIRY VESSEL 05/11/2026
PENGHAPUSAN FIELD PPH23 PADA ROLE FINANCE DONE
HAPUS FIELD ENTRY JOB INVOICE MENU TERIMA DAN MEJADIKAN FUNGSI KONFIRMASI PAID MENJADI PAID
buat history pasyment pada fpda 
PERBAIKAN untuk aturan cetak/pdf 
kotak nomor rekening EPDA, PDA, FDA, dan FPDA dibuat sejajar 2 mm dibawah garis akhir tabel; alamat kantor FDA/FPDA tetap berada di bagian bawah halaman, tepat di atas garis frame. Footer rekening tidak dipisah ke halaman berikutnya tanpa membawa baris tabel terakhir bersamanya
Cetak / PDF EPDA, FDA, PDA, dan FPDA langsung membuka dialog cetak tanpa jendela pratinjau baru. Proses cetak mencegah klik ganda dan tetap berjalan jika logo pada dokumen gagal dimuat dalam 3 detik.

## Catatan Perubahan

Setiap perubahan fitur, tampilan, atau alur kerja dicatat di bagian ini dengan tanggal dan ringkasan dampaknya. Jika perubahan memerlukan migrasi atau langkah deployment, catat juga langkah tersebut.

### 11/11/2026

- **Navigasi semua role:** sidebar tetap pada posisinya saat konten halaman digulir; daftar menu dapat digulir sendiri jika melebihi tinggi layar.
- **Finance → Request Payment:** kolom Customer disembunyikan pada hasil cetak voucher, tanpa mengubah tabel di layar.
- **FDA → Request Payment:** pilihan nomor FDA dan FPDA tersedia untuk JOB aktif. Nomor FDA diambil dari data FDA pada JOB; nomor FPDA diambil dari `pda_documents` untuk branch FDA, termasuk dokumen yang belum memiliki baris item. JOB tertutup tetap tidak dapat dipilih. Pastikan pembaruan `api/pda.php` ikut di-deploy ke server.
- **Reset nomor PDA/FPDA:** `database/reset_pda_fpda_data_and_numbers.sql` disiapkan untuk menghapus seluruh dokumen PDA Sales dan FPDA beserta itemnya, lalu mengosongkan sequence semua branch/tahun agar nomor berikutnya mulai `0001`. Skrip tidak menghapus job, FDA, atau catatan Finance; periksa hasil preflight untuk referensi Accounts Receivable dan Payment Voucher sebelum menjalankan. Wajib backup penuh dan tinjau dampak dokumen yang sudah disetujui sebelum eksekusi.
- **Finance → Accounts Payable → Input Payable:** tombol Tolak meminta alasan wajib dan mengembalikan voucher yang sudah disetujui ke status Ditolak. Pengaju FDA melihat alasan di Request Payment → Edit Payment dan dapat memperbaiki serta mengirim ulang voucher untuk persetujuan Manager. Penolakan dibatasi ke Finance pada branch pemilik voucher dan dicatat di audit log. Deploy perubahan frontend dan `api/state.php` bersama-sama.
- **HR Administrasi → Informasi Data Pekerja:** ekspor Excel sekarang mencakup seluruh field biodata dan pekerjaan yang tersedia di form, termasuk identitas, kontak darurat, status, kontrak, BPJS, dan rekening payroll. File ekspor berisi data pribadi; distribusikan hanya kepada pihak berwenang.
- **HR → Foto pekerja:** batas ukuran foto pada unggah oleh HR maupun penggantian foto profil pekerja ditetapkan maksimal 500 KB. Validasi diterapkan di frontend dan `api/hr.php`.
- **HR → Surat Permohonan pekerja:** pada PDF, identitas “NIK / No. Karyawan” diganti menjadi “Nomor Pekerja” dan nilainya diambil dari nomor pekerja pada profil HR, bukan dari NIK.
- **Pekerja → Download Slip Gaji:** PDF hasil unduhan dilindungi password dengan format Nomor Pekerja + 4 digit terakhir nomor rekening payroll dari data HR. Jika salah satu data belum lengkap, unduhan ditolak dan pekerja diminta menghubungi HR.
- **Role HR LGF:** ditambahkan role **HR ADMINISTRASI LGF** dan **PEKERJA LGF** dengan alur kerja yang sama seperti HR/Pekerja LGM. Admin membuat akun melalui menu Users. HR LGF hanya dapat melihat dan mengelola akun PEKERJA LGF; HR/Pekerja LGM tetap terpisah. Pemisahan ini ditegakkan pada API HR dan payroll, dan role pekerja tidak dapat dipindah antarperusahaan setelah data HR dibuat.
- **Payroll LGM/LGF:** batch payroll memiliki cakupan perusahaan terpisah; batch lama ditandai LGM, sedangkan HR LGF hanya dapat mengelola payroll LGF dan hanya memuat nomor pekerja yang terdaftar pada HR LGF. Terapkan migrasi `database/migrations/20261108_add_lgf_hr_roles_and_isolated_payroll.sql` di MariaDB sebelum mengaktifkan role baru. Deploy frontend dan API (`auth.php`, `bootstrap.php`, `hr.php`, `payroll.php`, `state.php`) bersama migrasi.
- **Admin → Users:** role HR ADMINISTRASI LGF kini dikenali sebagai role kantor pusat oleh service penyimpanan, sehingga pembuatan/perubahan akun tidak lagi mewajibkan branch.
- **Admin → Users:** kolom **Role User** ditampilkan di sebelah kanan kolom Branch pada daftar pengguna.
- **Tampilan role LGF:** identitas perusahaan pada header untuk HR ADMINISTRASI LGF dan PEKERJA LGF menampilkan “LENTERA GLOBAL FORWARDING”; role lain tetap menampilkan “LENTERA GLOBAL MARITIM”.
- **Pemulihan role akun HR:** `database/restore_hris001_hr_role.sql` disiapkan untuk mengembalikan hanya akun `HRIS001` dari `HR_ADMINISTRASI_LGF` ke `HR_ADMINISTRASI` jika role akun masih LGF. Jalankan pada database server yang benar dan verifikasi hasil sebelum dan sesudah update; file belum dijalankan karena database lokal yang dikonfigurasi tidak tersedia.
- **Tampilan role LGF:** header, navigasi, tombol utama, dan aksen HR/Pekerja untuk HR ADMINISTRASI LGF dan PEKERJA LGF menggunakan tema orange rust; tema role lainnya tidak berubah.
- **Pekerja LGF → Surat Permohonan:** nama perusahaan pada header dan alamat tujuan PDF ditampilkan sebagai “PT. LENTERA GLOBAL FORWARDING”; surat pekerja LGM tetap menggunakan nama perusahaan sebelumnya.
- **HR Administrasi LGM/LGF → Data administrasi pekerja:** field yang sebelumnya bertanda * kini opsional dan tanda * dihapus. Data inti akun (nama/email) dipertahankan saat input dikosongkan, sedangkan branch mengikuti branch akun pekerja; field lainnya dapat disimpan kosong.
- **HR Administrasi → Validasi data pekerja:** pesan validasi kini menyebut nama kolom yang formatnya bermasalah. Email akun lama yang tidak valid tetapi tidak diubah tetap dipertahankan agar tidak menghalangi penyimpanan field administrasi opsional.
