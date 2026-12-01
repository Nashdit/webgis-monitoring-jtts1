#!/usr/bin/env python3
"""
build_panorama_index.py
-----------------------
Memindai folder 03_PANORAMA/OPTIMIZED/ secara read-only dan menghasilkan
05_WEBGIS/data/panorama_index.json untuk pemetaan cepat Nama_Foto -> path relatif
per bulan pada aplikasi WebGIS (Leaflet + Pannellum).
"""

from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(r"D:\UIN STS JAMBI\SKRIPSI\DATA\WEBGIS_MONITORING_TOL")
OPTIMIZED_ROOT = PROJECT_ROOT / "03_PANORAMA" / "OPTIMIZED"
OUTPUT_JSON = PROJECT_ROOT / "05_WEBGIS" / "data" / "panorama_index.json"
MONTH_ORDER = ["April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November"]
JPEG_EXTS = {".jpg", ".jpeg"}


def build_index() -> dict:
    if not OPTIMIZED_ROOT.exists():
        raise FileNotFoundError(f"Folder OPTIMIZED tidak ditemukan: {OPTIMIZED_ROOT}")

    found_dirs = [d for d in OPTIMIZED_ROOT.iterdir() if d.is_dir()]
    order_map = {m.lower(): i for i, m in enumerate(MONTH_ORDER)}
    found_dirs.sort(key=lambda p: (order_map.get(p.name.lower(), 999), p.name.lower()))

    months = []
    summary = {}
    data = {}
    duplicates = {}

    for month_dir in found_dirs:
        month_name = month_dir.name
        months.append(month_name)
        entries_by_stem = defaultdict(list)
        total_files = 0

        for root, dirs, files in os.walk(month_dir):
            dirs.sort()
            files.sort()
            for fname in files:
                if Path(fname).suffix.lower() not in JPEG_EXTS:
                    continue
                if fname.startswith("."):
                    continue
                fpath = Path(root) / fname
                if fpath.stat().st_size == 0:
                    continue
                total_files += 1
                stem = Path(fname).stem
                rel_posix = fpath.relative_to(month_dir).as_posix()
                entries_by_stem[stem].append(rel_posix)

        month_map = {}
        month_dups = {}
        for stem in sorted(entries_by_stem.keys()):
            paths = entries_by_stem[stem]
            # Jika terdapat 2 sesi pada bulan yang sama, gunakan sesi terbaru (urutan terakhir)
            month_map[stem] = paths[-1]
            if len(paths) > 1:
                month_dups[stem] = paths

        data[month_name] = month_map
        summary[month_name] = {
            "total_files": total_files,
            "unique_points": len(month_map),
            "duplicate_points": len(month_dups),
        }
        if month_dups:
            duplicates[month_name] = month_dups

    return {
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "base_path": "03_PANORAMA/OPTIMIZED",
        "format": "equirectangular",
        "resolution": "4096x2048",
        "months": months,
        "summary": summary,
        "data": data,
        "duplicates": duplicates,
    }


def main() -> None:
    index_obj = build_index()
    OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_JSON, "w", encoding="utf-8") as f:
        json.dump(index_obj, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Berhasil membuat: {OUTPUT_JSON} ({OUTPUT_JSON.stat().st_size:,} bytes)")
    for m in index_obj["months"]:
        s = index_obj["summary"][m]
        print(f"  - {m:8s}: {s['total_files']} file | {s['unique_points']} titik unik | {s['duplicate_points']} duplikat")


if __name__ == "__main__":
    main()
