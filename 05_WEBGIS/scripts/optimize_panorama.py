#!/usr/bin/env python3
"""
optimize_panorama.py
--------------------
Pipeline optimasi koleksi foto panorama 360° (equirectangular) untuk WebGIS
Monitoring Pembangunan Jalan Tol (Leaflet.js + Pannellum).

Aturan Keamanan:
- 100% READ-ONLY terhadap data sumber di 03_PANORAMA/<Bulan>/.
- Seluruh output ditulis ke 03_PANORAMA/OPTIMIZED/<Bulan>/<Subfolder>/<Nama_Foto>.<ext>.
- Penulisan atomik (.tmp -> replace) & mendukung fitur resume (skip file yang sudah selesai).
- Aman terhadap karakter '+' dan spasi pada nama file/folder di Windows.
"""

from __future__ import annotations

import argparse
import csv
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, List, Tuple

from PIL import Image, ImageOps

# Hindari warning DecompressionBomb untuk foto panorama 60 MP (11008 x 5504)
Image.MAX_IMAGE_PIXELS = None

DEFAULT_SOURCE_ROOT = Path(r"D:\UIN STS JAMBI\SKRIPSI\DATA\WEBGIS_MONITORING_TOL\03_PANORAMA")
MONTH_ORDER = ["April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November"]
EXCLUDED_TOP_DIRS = {"optimized", "original"}
JPEG_EXTENSIONS = {".jpg", ".jpeg"}


def discover_source_images(source_root: Path, months: List[str] | None = None) -> List[Tuple[str, Path, Path]]:
    """
    Memindai seluruh foto JPG di folder bulan sumber (read-only),
    mengecualikan folder OPTIMIZED/ORIGINAL agar tidak memproses ulang output.
    """
    if not source_root.exists():
        raise FileNotFoundError(f"Folder sumber tidak ditemukan: {source_root}")

    available_dirs = [
        d for d in source_root.iterdir()
        if d.is_dir() and d.name.lower() not in EXCLUDED_TOP_DIRS
    ]

    # Urutkan sesuai urutan kronologis bulan, lalu sisanya alfabetis
    order_map = {name.lower(): idx for idx, name in enumerate(MONTH_ORDER)}
    canonical_map = {name.lower(): name for name in MONTH_ORDER}
    available_dirs.sort(key=lambda p: (order_map.get(p.name.lower(), 999), p.name.lower()))

    if months:
        wanted = {m.strip().lower() for m in months}
        available_dirs = [d for d in available_dirs if d.name.lower() in wanted]

    output_root = source_root / "OPTIMIZED"
    items: List[Tuple[str, Path, Path]] = []

    for month_dir in available_dirs:
        month_name = canonical_map.get(month_dir.name.lower(), month_dir.name)
        for root, dirs, files in os.walk(month_dir):
            dirs.sort()
            files.sort()
            for fname in files:
                if Path(fname).suffix.lower() not in JPEG_EXTENSIONS:
                    continue
                src_path = Path(root) / fname
                rel_inside_month = src_path.relative_to(month_dir)
                dst_path = output_root / month_name / rel_inside_month
                items.append((month_name, src_path, dst_path))

    return items


def process_single_image(task: Tuple[str, str, str, int, int, int, bool]) -> Dict[str, object]:
    """
    Memproses 1 foto panorama secara aman (read-only pada sumber, atomic write pada tujuan).
    """
    month, src_str, dst_str, target_w, target_h, quality, overwrite = task
    src_path = Path(src_str)
    dst_path = Path(dst_str)

    # Pengaman ketat: pastikan tujuan tidak pernah menimpa file sumber
    if src_path.resolve() == dst_path.resolve():
        raise RuntimeError(f"BAHAYA: Path tujuan sama dengan sumber: {src_path}")

    src_size = src_path.stat().st_size
    t0 = time.perf_counter()

    # Fitur Resume: lewati jika output sudah ada dan valid
    if not overwrite and dst_path.exists() and dst_path.stat().st_size > 0:
        try:
            with Image.open(dst_path) as existing:
                dst_w, dst_h = existing.size
            if dst_w == target_w and dst_h == target_h:
                dst_size = dst_path.stat().st_size
                return {
                    "month": month,
                    "rel_path": str(src_path.relative_to(src_path.parents[2])) if len(src_path.parents) > 2 else src_path.name,
                    "filename": src_path.name,
                    "src_path": str(src_path),
                    "dst_path": str(dst_path),
                    "src_dim": "",
                    "dst_dim": f"{dst_w}x{dst_h}",
                    "src_bytes": src_size,
                    "dst_bytes": dst_size,
                    "elapsed_sec": round(time.perf_counter() - t0, 3),
                    "status": "skipped",
                    "error": "",
                }
        except Exception:
            # Jika file tujuan rusak/tidak lengkap, proses ulang
            pass

    tmp_path = dst_path.with_name(f".{dst_path.name}.tmp")
    try:
        dst_path.parent.mkdir(parents=True, exist_ok=True)

        with Image.open(src_path) as img:
            # Tangani orientasi EXIF agar foto tidak miring/terbalik
            img = ImageOps.exif_transpose(img)
            src_w, src_h = img.size

            if img.mode != "RGB":
                img = img.convert("RGB")

            if (src_w, src_h) != (target_w, target_h):
                resized = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
            else:
                resized = img

            # Simpan baseline JPEG kualitas 88 (tanpa EXIF/GPano 11K lama yang bisa bentrok)
            resized.save(
                tmp_path,
                format="JPEG",
                quality=quality,
                optimize=True,
                subsampling="4:2:0",
                progressive=False,
            )

        os.replace(tmp_path, dst_path)
        dst_size = dst_path.stat().st_size
        elapsed = time.perf_counter() - t0

        return {
            "month": month,
            "rel_path": "",
            "filename": src_path.name,
            "src_path": str(src_path),
            "dst_path": str(dst_path),
            "src_dim": f"{src_w}x{src_h}",
            "dst_dim": f"{target_w}x{target_h}",
            "src_bytes": src_size,
            "dst_bytes": dst_size,
            "elapsed_sec": round(elapsed, 3),
            "status": "ok",
            "error": "",
        }

    except Exception as exc:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        return {
            "month": month,
            "rel_path": "",
            "filename": src_path.name,
            "src_path": str(src_path),
            "dst_path": str(dst_path),
            "src_dim": "",
            "dst_dim": "",
            "src_bytes": src_size,
            "dst_bytes": 0,
            "elapsed_sec": round(time.perf_counter() - t0, 3),
            "status": "error",
            "error": str(exc),
        }


def fmt_mb(num_bytes: int) -> str:
    return f"{num_bytes / (1024 * 1024):.2f} MB"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Optimasi panorama 360° (4096x2048 Lanczos, JPEG Q88) ke folder OPTIMIZED."
    )
    parser.add_argument(
        "--source-root",
        type=Path,
        default=DEFAULT_SOURCE_ROOT,
        help=f"Direktori 03_PANORAMA (default: {DEFAULT_SOURCE_ROOT})",
    )
    parser.add_argument("--width", type=int, default=4096, help="Lebar target (default: 4096)")
    parser.add_argument("--height", type=int, default=2048, help="Tinggi target (default: 2048)")
    parser.add_argument("--quality", type=int, default=88, help="Kualitas JPEG 1-95 (default: 88)")
    parser.add_argument("--limit", type=int, default=0, help="Batasi jumlah foto (0 = semua)")
    parser.add_argument("--months", nargs="*", help="Filter bulan tertentu (misal: April Mei)")
    parser.add_argument(
        "--workers",
        type=int,
        default=min(6, os.cpu_count() or 4),
        help="Jumlah worker paralel (default: 6)",
    )
    parser.add_argument("--overwrite", action="store_true", help="Timpa output yang sudah ada")
    parser.add_argument(
        "--report-csv",
        type=Path,
        default=None,
        help="Path file CSV laporan perbandingan ukuran",
    )
    args = parser.parse_args()

    items = discover_source_images(args.source_root, args.months)
    total_found = len(items)
    if args.limit > 0:
        items = items[: args.limit]

    print(f"Source root  : {args.source_root}")
    print(f"Output root  : {args.source_root / 'OPTIMIZED'}")
    print(f"Target spec  : {args.width}x{args.height} px | Lanczos | JPEG quality={args.quality}")
    print(f"Total scan   : {total_found} foto | Akan diproses: {len(items)} foto | Workers: {args.workers}")
    print("-" * 96)

    tasks = [
        (month, str(src), str(dst), args.width, args.height, args.quality, args.overwrite)
        for month, src, dst in items
    ]

    results: List[Dict[str, object]] = []
    t_wall0 = time.perf_counter()

    if args.workers <= 1 or len(tasks) <= 1:
        for idx, task in enumerate(tasks, 1):
            res = process_single_image(task)
            res["rel_path"] = str(Path(task[1]).relative_to(args.source_root))
            results.append(res)
            saving = (
                (1.0 - (res["dst_bytes"] / res["src_bytes"])) * 100.0
                if res["src_bytes"] and res["dst_bytes"]
                else 0.0
            )
            print(
                f"[{idx:4d}/{len(tasks)}] {res['status'].upper():7s} | {res['rel_path']} | "
                f"{res['src_dim'] or '-':>10s} -> {res['dst_dim'] or '-':>9s} | "
                f"{fmt_mb(res['src_bytes']):>9s} -> {fmt_mb(res['dst_bytes']):>8s} "
                f"(-{saving:5.1f}%) | {res['elapsed_sec']:.2f}s"
            )
    else:
        rel_lookup = {str(src): str(src.relative_to(args.source_root)) for _, src, _ in items}
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            future_map = {pool.submit(process_single_image, t): t for t in tasks}
            done_cnt = 0
            for fut in as_completed(future_map):
                done_cnt += 1
                res = fut.result()
                res["rel_path"] = rel_lookup.get(res["src_path"], res["filename"])
                results.append(res)
                if done_cnt <= 10 or done_cnt % 50 == 0 or done_cnt == len(tasks) or res["status"] == "error":
                    saving = (
                        (1.0 - (res["dst_bytes"] / res["src_bytes"])) * 100.0
                        if res["src_bytes"] and res["dst_bytes"]
                        else 0.0
                    )
                    print(
                        f"[{done_cnt:4d}/{len(tasks)}] {res['status'].upper():7s} | {res['rel_path']} | "
                        f"{fmt_mb(res['src_bytes']):>9s} -> {fmt_mb(res['dst_bytes']):>8s} "
                        f"(-{saving:5.1f}%) | {res['elapsed_sec']:.2f}s"
                    )

    wall_elapsed = time.perf_counter() - t_wall0
    results.sort(key=lambda r: str(r["rel_path"]))

    ok_cnt = sum(1 for r in results if r["status"] == "ok")
    skip_cnt = sum(1 for r in results if r["status"] == "skipped")
    err_cnt = sum(1 for r in results if r["status"] == "error")
    sum_src = sum(int(r["src_bytes"]) for r in results if r["status"] != "error")
    sum_dst = sum(int(r["dst_bytes"]) for r in results if r["status"] != "error")
    pct_saved = (1.0 - (sum_dst / sum_src)) * 100.0 if sum_src else 0.0

    print("-" * 96)
    print(f"Selesai dalam {wall_elapsed:.2f} detik | OK: {ok_cnt} | Skipped (resume): {skip_cnt} | Error: {err_cnt}")
    print(f"Total Sebelum : {fmt_mb(sum_src)} ({sum_src:,} bytes)")
    print(f"Total Sesudah : {fmt_mb(sum_dst)} ({sum_dst:,} bytes)")
    print(f"Penghematan   : {fmt_mb(sum_src - sum_dst)} ({pct_saved:.2f}%)")

    if args.report_csv:
        args.report_csv.parent.mkdir(parents=True, exist_ok=True)
        fieldnames = [
            "month",
            "rel_path",
            "filename",
            "src_dim",
            "dst_dim",
            "src_bytes",
            "dst_bytes",
            "src_mb",
            "dst_mb",
            "saving_pct",
            "elapsed_sec",
            "status",
            "error",
        ]
        with open(args.report_csv, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            for r in results:
                sb = int(r["src_bytes"])
                db = int(r["dst_bytes"])
                spct = (1.0 - db / sb) * 100.0 if sb and db else 0.0
                writer.writerow({
                    "month": r["month"],
                    "rel_path": r["rel_path"],
                    "filename": r["filename"],
                    "src_dim": r["src_dim"],
                    "dst_dim": r["dst_dim"],
                    "src_bytes": sb,
                    "dst_bytes": db,
                    "src_mb": f"{sb / (1024 * 1024):.3f}",
                    "dst_mb": f"{db / (1024 * 1024):.3f}",
                    "saving_pct": f"{spct:.2f}",
                    "elapsed_sec": r["elapsed_sec"],
                    "status": r["status"],
                    "error": r["error"],
                })
        print(f"Laporan CSV   : {args.report_csv}")

    return 0 if err_cnt == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
