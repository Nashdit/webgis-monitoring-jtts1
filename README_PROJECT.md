# README_PROJECT — WebGIS Monitoring Pembangunan Jalan Tol

## 1. Deskripsi Proyek

WebGIS ini dikembangkan untuk memantau perkembangan pembangunan jalan tol dengan memanfaatkan data orthophoto dan panorama 360°. Aplikasi menyajikan informasi spasial secara interaktif sehingga pengguna dapat melihat kondisi area penelitian berdasarkan periode pengamatan.

## 2. Tujuan

- Menampilkan orthophoto area penelitian berdasarkan bulan pengamatan.
- Menampilkan lokasi pengambilan panorama 360° pada peta.
- Memungkinkan pengguna membuka panorama 360° dari titik yang dipilih.
- Menyediakan fitur riwayat (*History*) untuk membandingkan perkembangan pembangunan dari waktu ke waktu.
- Menyajikan data spasial melalui antarmuka WebGIS yang mudah digunakan.

## 3. Teknologi yang Digunakan

- **HTML** — struktur halaman aplikasi.
- **CSS** — tampilan dan tata letak antarmuka.
- **JavaScript** — logika dan interaksi aplikasi.
- **Leaflet.js** — peta interaktif.
- **Leaflet.markercluster** — pengelompokan marker panorama untuk menjaga performa peta.
- **Pannellum** — penampil foto panorama 360°.

## 4. Periode Pengamatan

Data pengamatan dikelompokkan berdasarkan bulan:
- April
- Mei
- Juni
- Juli

Pastikan nama folder dan pilihan bulan di aplikasi menggunakan penamaan yang konsisten dengan periode data sebenarnya.

## 5. Struktur Folder Data

```text
WEBGIS_MONITORING_TOL/
├── README_PROJECT.md
├── 01_DATA_SPASIAL/
│   ├── titik_panorama.geojson
│   ├── centerline.geojson
│   └── batas_area.geojson
├── 02_ORTHOPHOTO/
│   ├── April/
│   │   └── tiles/
│   ├── Mei/
│   │   └── tiles/
│   ├── Juni/
│   │   └── tiles/
│   └── Juli/
│       └── tiles/
├── 03_PANORAMA/
│   ├── April/
│   ├── Mei/
│   ├── Juni/
│   └── Juli/
├── 04_ASSET/
│   ├── icon/
│   ├── logo/
│   └── image/
└── 05_WEBGIS/
    ├── index.html
    ├── css/
    │   └── style.css
    ├── js/
    │   └── script.js
    └── README.md
```

Struktur di atas merupakan rancangan folder. Nama file atau folder boleh disesuaikan jika data aktual menggunakan nama yang berbeda. Jangan membuat file data palsu jika file sumber belum tersedia.

## 6. Keterangan Data

### 6.1 Data Spasial

Folder `01_DATA_SPASIAL/` berisi data spasial yang diekspor dari QGIS dalam format GeoJSON.

| File | Keterangan |
|---|---|
| `titik_panorama.geojson` | Lokasi titik pengambilan foto panorama 360°. |
| `centerline.geojson` | Garis tengah atau trase jalan tol. |
| `batas_area.geojson` | Batas wilayah penelitian. |

Gunakan sistem koordinat EPSG:4326 untuk GeoJSON yang akan ditampilkan oleh Leaflet. Pastikan atribut identitas titik panorama tersedia dan bernama `point_id`.

### 6.2 Data Orthophoto

Folder `02_ORTHOPHOTO/` berisi orthophoto untuk setiap bulan pengamatan. Orthophoto sebaiknya disiapkan sebagai tile XYZ agar pemuatan peta di browser lebih efisien.

Pola alamat tile yang digunakan Leaflet umumnya:

```text
{z}/{x}/{y}.png
```

Sesuaikan ekstensi dan pola URL dengan hasil ekspor tile yang sebenarnya. Jangan menganggap tile tersedia sebelum memeriksa isi folder.

### 6.3 Data Panorama 360°

Folder `03_PANORAMA/` berisi foto panorama yang dikelompokkan berdasarkan bulan pengambilan.

**Aturan penamaan file:**
- Nama file foto harus sama persis dengan nilai `point_id` pada `titik_panorama.geojson`, tanpa ekstensi file.
- Contoh `point_id`: `110+225 L1`.
- Contoh nama file: `110+225 L1.jpg`.
- Perhatikan tanda `+`, spasi, huruf, dan ekstensi file.

Karena nama file sudah sama dengan `point_id`, aplikasi tidak memerlukan `mapping_foto.csv` selama struktur folder bulanan konsisten.

Contoh pencarian foto:
- Bulan terpilih: `April`.
- Titik terpilih: `110+225 L1`.
- File yang dicari: `03_PANORAMA/April/110+225 L1.jpg`.

Jika foto untuk titik tersebut tidak tersedia pada bulan yang dipilih, tampilkan informasi bahwa panorama belum tersedia. Jangan mengganti atau menampilkan foto dari bulan lain secara otomatis.

## 7. Fitur Utama Aplikasi

1. **Peta interaktif** — menampilkan area penelitian, centerline, orthophoto, dan titik panorama.
2. **Pemilihan bulan** — pengguna dapat memilih periode pengamatan April, Mei, Juni, atau Juli.
3. **Orthophoto bulanan** — tampilan orthophoto berubah mengikuti bulan yang dipilih.
4. **Titik panorama** — marker menunjukkan lokasi pengambilan foto 360°.
5. **Panorama 360°** — panorama dibuka menggunakan Pannellum setelah marker dipilih.
6. **History** — memungkinkan pengguna meninjau data berdasarkan periode pengamatan.
7. **Clustering marker** — marker dikelompokkan pada skala peta tertentu untuk mengurangi kepadatan visual dan menjaga performa.

## 8. Aturan Perilaku Aplikasi

- Saat bulan diganti, tampilkan orthophoto untuk bulan tersebut.
- Tampilkan hanya marker yang memiliki foto pada bulan terpilih, jika aturan ini sesuai dengan kebutuhan tampilan.
- Hubungkan marker dengan foto berdasarkan `point_id` dan folder bulan.
- Muat foto panorama hanya ketika pengguna memilih marker; jangan memuat seluruh foto saat aplikasi pertama kali dibuka.
- Ketika pengguna memilih marker lain, tutup atau bersihkan viewer panorama sebelumnya sebelum memuat foto baru.
- Gunakan clustering dan pengaturan ukuran marker yang sesuai dengan tingkat zoom.
- Tampilkan pesan yang jelas jika foto tidak ditemukan.
- Pertahankan posisi dan geometri data sesuai sumber. Jangan menggeser, mengubah, atau membuat koordinat baru tanpa instruksi.
- Jangan mengubah, menghapus, menimpa, atau mengompresi data sumber tanpa persetujuan.
- Jangan membuat data, nama file, tanggal, atribut, atau informasi pengamatan yang tidak tersedia.

## 9. Panduan Pengembangan dengan Antigravity

- Baca `README_PROJECT.md` sebelum melakukan perubahan pada proyek.
- Periksa struktur folder dan nama file aktual terlebih dahulu.
- Gunakan file sumber yang tersedia; jangan mengasumsikan semua file dalam rancangan folder sudah ada.
- Kembangkan aplikasi secara bertahap: peta dasar, orthophoto, marker, viewer panorama, fitur History, kemudian optimasi.
- Pisahkan struktur HTML, CSS, dan JavaScript agar mudah dipelihara.
- Gunakan path relatif yang sesuai dengan lokasi file dalam proyek.
- Setelah setiap tahap, uji fitur yang dibuat dan laporkan file yang ditambah atau diubah.
- Jangan menghapus atau mengganti implementasi yang sudah berfungsi tanpa alasan dan persetujuan.

## 10. Catatan

Dokumen ini merupakan pedoman awal proyek. Detail seperti nama area penelitian, sistem koordinat sumber, tanggal pengambilan data, jumlah titik, dan konfigurasi tile perlu disesuaikan dengan data penelitian yang sebenarnya.
