# WebGIS Monitoring Pembangunan — JTTS Palembang–Betung Seksi 3

Aplikasi WebGIS interaktif berbasis **Leaflet.js**, **Leaflet.markercluster**, dan **Pannellum** untuk memantau perkembangan konstruksi jalan tol segmen **STA 97+000 s.d. 111+690** menggunakan data spasial GeoJSON, Orthophoto XYZ Tiles bulanan, dan foto panorama 360° (periode **April – Agustus 2026**).

---

## Struktur Kode (`05_WEBGIS/`)

```text
05_WEBGIS/
├── index.html                        # Struktur halaman & layout responsif
├── css/
│   └── style.css                     # Desain antarmuka, scroll panel, & styling klaster
├── js/
│   └── script.js                     # Logika peta, layer, History, & viewer Pannellum
├── data/
│   └── panorama_index.json           # Indeks path panorama per bulan (read-only dari OPTIMIZED/)
├── scripts/
│   ├── optimize_panorama.py          # Skrip optimasi panorama 4096×2048 Lanczos Q88 (resume-ready)
│   ├── build_panorama_index.py       # Skrip pembangkit panorama_index.json
│   └── optimization_report_full.csv  # Laporan perbandingan ukuran sebelum vs sesudah optimasi
└── README.md
```

---

## Cara Menjalankan Aplikasi Secara Lokal

Karena aplikasi memuat file GeoJSON, Orthophoto XYZ, dan foto panorama melalui `fetch()` dengan path relatif (`../01_DATA_SPASIAL/`, `../02_ORTHOPHOTO/`, `../03_PANORAMA/OPTIMIZED/`, `../04_ASSET/`), jalankan local HTTP server dari **folder root proyek**:

```powershell
cd "D:\UIN STS JAMBI\SKRIPSI\DATA\WEBGIS_MONITORING_TOL"
python -m http.server 8000
```

Buka browser dan kunjungi:
`http://localhost:8000/05_WEBGIS/`

---

## Fitur Utama

1. **Peta Interaktif Leaflet.js:**
   - 3 pilihan peta dasar (*Google Satellite*, *OpenStreetMap*, *CartoDB Positron*).
   - Layer tematik dengan urutan pane terkunci: **Orthophoto XYZ Bulanan** (Zoom 14–19 + slider transparansi), **Batas Area Penelitian**, **Centerline Trase Tol**, dan **Titik Panorama 360°**.
   - Sanitasi non-destruktif di sisi browser untuk menyaring fitur outlier/geometri kosong pada `centerline.geojson` dan `batas_area.geojson` tanpa mengubah file asli.
2. **Klasterisasi & Performa Peta:**
   - Menggunakan `Leaflet.markercluster` dengan *chunked loading*, cache klaster per bulan, dan ukuran marker proporsional terhadap tingkat zoom (tanpa label permanen).
   - Pada zoom 19, klaster pecah penuh agar keempat posisi per STA (`L1`, `L2`, `R1`, `R2`) dapat dipilih dengan presisi.
3. **Panorama 360° (Pannellum):**
   - *Lazy loading* hanya saat marker diklik; viewer lama dibersihkan otomatis (`destroy()`) sebelum memuat panorama baru.
   - Pencarian otomatis berdasarkan atribut `Nama_Foto` dan bulan aktif dengan URL-encoding aman (`+` → `%2B`, spasi → `%20`).
   - Menampilkan pesan jelas jika panorama belum tersedia pada bulan terpilih (tidak pernah mengganti dengan foto bulan lain).
4. **Fitur History & Pencarian STA:**
   - Navigasi bulan melalui tombol **Apr–Agu**, tombol `‹`/`›`, slider timeline, pintasan keyboard `←`/`→`, serta mode **Putar / Jeda** otomatis.
   - **Bilah Riwayat Titik** di panel panorama untuk melompat antar-bulan pada titik yang sama sambil mempertahankan sudut pandang kamera (`yaw`, `pitch`, `hfov`).
   - **Pencarian Cepat STA / `Nama_Foto`** dengan autocomplete dan fokus peta otomatis.

---

## Memperbarui Optimasi & Indeks Panorama (Jika Ada Foto Baru)

Jika ada tambahan foto baru di `03_PANORAMA/<Bulan>/`:

```powershell
# 1. Jalankan optimasi (otomatis melewati file yang sudah selesai via resume)
python "D:\UIN STS JAMBI\SKRIPSI\DATA\WEBGIS_MONITORING_TOL\05_WEBGIS\scripts\optimize_panorama.py" --workers 6

# 2. Perbarui indeks JSON untuk WebGIS
python "D:\UIN STS JAMBI\SKRIPSI\DATA\WEBGIS_MONITORING_TOL\05_WEBGIS\scripts\build_panorama_index.py"
```
