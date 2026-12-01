/**
 * WebGIS Monitoring Pembangunan — JTTS Palembang–Betung Seksi 3
 * Versi Final (Tahap 2–7):
 * - Peta Interaktif Leaflet.js, Basemap Switcher, Skala, & Koordinat (rAF-throttled)
 * - Orthophoto XYZ Bulanan (April–Agustus, Zoom 14–19, Bounds-clamped, Cached)
 * - Data Spasial GeoJSON (Centerline, Batas Area, Titik Panorama) dengan sanitasi non-destruktif
 * - Marker Panorama & Leaflet.markercluster (Cached per Bulan, Zoom-proportional)
 * - Pannellum 360° (Lazy Loading, Destroy Lifecycle, AbortController, Safe URL Encoding)
 * - Fitur History Interaktif (Timeline, Auto-Play, Riwayat Lintas Bulan + Camera View Preservation, Pencarian STA Debounced)
 *
 * Seluruh path menggunakan path relatif dari root proyek (index.html).
 * Data sumber bersifat 100% read-only.
 */

"use strict";

/* ==========================================================================
   BASE URL MEDIA EKSTERNAL (HUGGING FACE DATASETS)
   ========================================================================== */
const MEDIA_BASE_URL = "https://huggingface.co/datasets/adtia08/webgis-monitoring-jtts/resolve/main/";

/* ==========================================================================
   KONFIGURASI APLIKASI
   ========================================================================== */
const APP_CONFIG = {
    projectName: "JTTS Palembang – Betung Seksi 3",
    defaultCenter: [-2.830512, 104.281474],
    defaultZoom: 14,
    defaultBounds: [
        [-2.8367, 104.2103],
        [-2.8251, 104.3508],
    ],
    minZoom: 11,
    maxZoom: 20,

    // Bounding box validasi koridor proyek (non-destruktif untuk menyaring outlier CAD)
    corridorFilterBBox: {
        minLon: 104.10,
        maxLon: 104.50,
        minLat: -3.00,
        maxLat: -2.70,
    },

    // 8 periode pengamatan aktual yang tersedia pada 02_ORTHOPHOTO/ & 03_PANORAMA/OPTIMIZED/
    months: ["April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November"],
    monthShortLabels: {
        April: "Apr",
        Mei: "Mei",
        Juni: "Jun",
        Juli: "Jul",
        Agustus: "Agu",
        September: "Sep",
        Oktober: "Okt",
        November: "Nov",
    },
    defaultMonth: "April",
    yearLabel: "2026",
    historyPlayIntervalMs: 2500,
    searchDebounceMs: 120,

    // Konfigurasi Orthophoto XYZ Tiles aktual hasil audit (GDAL2Tiles, tms: false, zoom 14–19)
    orthophoto: {
        minNativeZoom: 14,
        maxNativeZoom: 19,
        minZoom: 12,
        maxZoom: 20,
        // PNG transparan 1x1 px (data URI) agar ubin kosong tidak memicu ikon error berulang
        transparentTileUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        boundsByMonth: {
            April: [[-2.834874, 104.214039], [-2.826151, 104.348909]],
            Mei: [[-2.834749, 104.214358], [-2.826224, 104.348785]],
            Juni: [[-2.836632, 104.215512], [-2.825898, 104.350825]],
            Juli: [[-2.836684, 104.215504], [-2.825891, 104.349605]],
            Agustus: [[-2.836650, 104.215473], [-2.825131, 104.349616]],
            September: [[-2.836568, 104.215348], [-2.824918, 104.348805]],
            Oktober: [[-2.836390, 104.215946], [-2.825568, 104.348218]],
            November: [[-2.836296, 104.215629], [-2.825872, 104.348460]],
        },
    },

    // Path data vektor & indeks lokal, serta media orthophoto/panorama dari Hugging Face Datasets
    paths: {
        titikPanorama: "01_DATA_SPASIAL/titik_panorama.geojson",
        centerline: "01_DATA_SPASIAL/centerline.geojson",
        batasArea: "01_DATA_SPASIAL/batas_area.geojson",
        orthophotoBase: `${MEDIA_BASE_URL}02_ORTHOPHOTO`,
        panoramaOptimizedBase: `${MEDIA_BASE_URL}03_PANORAMA/OPTIMIZED`,
        panoramaIndex: "05_WEBGIS/data/panorama_index.json",
    },
};

/* ==========================================================================
   STATE APLIKASI TERPUSAT
   ========================================================================== */
const AppState = {
    map: null,
    basemaps: {},
    activeBasemapKey: "satellite",
    activeMonth: APP_CONFIG.defaultMonth,
    orthoOpacity: 1.0,
    corridorBounds: null,

    // Data hasil fetch (read-only)
    panoramaIndex: null,
    panoramaGeoJSON: null,
    featureByName: new Map(),
    monthsByPointName: new Map(), // Nama_Foto -> Set<string> bulan yang tersedia

    // State peta, bounds dinamis dari batas_area.geojson, & cache klaster
    orthophotoBounds: null,
    boundaryCanvasRenderer: null,
    centerlineCanvasRenderer: null,
    clusterCache: {}, // monthName -> { group, markersByName, count }
    activeMarkersByName: new Map(),
    layers: {
        orthophoto: null,
        centerline: null,
        batasArea: null,
        panoramaCluster: null,
    },
    layerVisibility: {
        orthophoto: true,
        centerline: true,
        batasArea: true,
        panorama: true,
    },

    // Status marker aktif, viewer Pannellum, & kontrol performa
    activeMarkerCount: 0,
    selectedMarker: null,
    selectedFeature: null,
    activePanoName: null,
    panoViewer: null,
    panoLoadToken: 0,
    mapLoadingTimerId: null,
    historyTimerId: null,
    searchDebounceId: null,
    coordRafPending: false,
    latestMouseLatLng: null,
};

/* ==========================================================================
   1. INISIALISASI PETA LEAFLET, PANES, ZOOM TIER & BASEMAP
   ========================================================================== */
function updateMapZoomTierClass(zoom) {
    const mapEl = document.getElementById("map");
    if (!mapEl) return;

    mapEl.classList.remove("zoom-tier-sm", "zoom-tier-md", "zoom-tier-lg");
    if (zoom <= 15) {
        mapEl.classList.add("zoom-tier-sm");
    } else if (zoom <= 17) {
        mapEl.classList.add("zoom-tier-md");
    } else {
        mapEl.classList.add("zoom-tier-lg");
    }
}

function initMap() {
    AppState.basemaps = {
        satellite: L.tileLayer("https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", {
            attribution: "Imagery &copy; Google Satellite",
            maxZoom: 20,
            keepBuffer: 1,
            updateWhenIdle: true,
            updateWhenZooming: false,
        }),
        osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
            attribution: "&copy; OpenStreetMap contributors",
            maxZoom: 19,
            keepBuffer: 1,
            updateWhenIdle: true,
            updateWhenZooming: false,
        }),
        positron: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
            attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
            maxNativeZoom: 16,
            maxZoom: 19,
            keepBuffer: 1,
            updateWhenIdle: true,
            updateWhenZooming: false,
        }),
    };

    const map = L.map("map", {
        center: APP_CONFIG.defaultCenter,
        zoom: APP_CONFIG.defaultZoom,
        minZoom: APP_CONFIG.minZoom,
        maxZoom: APP_CONFIG.maxZoom,
        layers: [AppState.basemaps[AppState.activeBasemapKey]],
        zoomControl: true,
        preferCanvas: true,
        fadeAnimation: false,
        wheelDebounceTime: 80,
        wheelPxPerZoomLevel: 90,
    });

    map.createPane("orthophotoPane").style.zIndex = 300;
    map.createPane("boundaryPane").style.zIndex = 410;
    map.createPane("centerlinePane").style.zIndex = 420;

    // Renderer Canvas khusus per pane agar layer vektor (batas area & centerline) ringan dan tetap sesuai z-index
    AppState.boundaryCanvasRenderer = L.canvas({ pane: "boundaryPane", padding: 0.35 });
    AppState.centerlineCanvasRenderer = L.canvas({ pane: "centerlinePane", padding: 0.35 });

    L.control.scale({
        position: "bottomright",
        metric: true,
        imperial: false,
        maxWidth: 160,
    }).addTo(map);

    map.fitBounds(APP_CONFIG.defaultBounds, { padding: [24, 24] });

    const coordEl = document.getElementById("coord-display");
    const zoomEl = document.getElementById("zoom-display");

    // Throttle pembaruan koordinat kursor menggunakan requestAnimationFrame (Tahap 7)
    map.on("mousemove", (evt) => {
        AppState.latestMouseLatLng = evt.latlng;
        if (AppState.coordRafPending) return;
        AppState.coordRafPending = true;
        requestAnimationFrame(() => {
            AppState.coordRafPending = false;
            if (AppState.latestMouseLatLng && coordEl) {
                const { lat, lng } = AppState.latestMouseLatLng;
                coordEl.textContent = `Lat: ${lat.toFixed(5)}, Lon: ${lng.toFixed(5)}`;
            }
        });
    });

    const syncZoomUI = () => {
        const z = map.getZoom();
        if (zoomEl) zoomEl.textContent = `Zoom: ${z}`;
        updateMapZoomTierClass(z);
    };
    map.on("zoomend", syncZoomUI);
    syncZoomUI();

    AppState.map = map;
}

/* ==========================================================================
   2. GANTI BASEMAP
   ========================================================================== */
function switchBasemap(key) {
    if (!AppState.basemaps[key] || key === AppState.activeBasemapKey) return;

    const map = AppState.map;
    map.removeLayer(AppState.basemaps[AppState.activeBasemapKey]);
    AppState.basemaps[key].addTo(map);
    AppState.basemaps[key].bringToBack();
    AppState.activeBasemapKey = key;

    document.querySelectorAll(".basemap-option").forEach((label) => {
        const input = label.querySelector("input");
        label.classList.toggle("active", input.value === key);
    });
}

/* ==========================================================================
   3. INTEGRASI ORTHOPHOTO XYZ TILES BULANAN (BOUNDS-CLAMPED & MEMORY-SAFE)
   ========================================================================== */
function setMapLoading(isLoading, message = "Memuat orthophoto...") {
    const badgeEl = document.getElementById("map-loading-badge");
    const textEl = document.getElementById("map-loading-text");

    if (AppState.mapLoadingTimerId !== null) {
        clearTimeout(AppState.mapLoadingTimerId);
        AppState.mapLoadingTimerId = null;
    }

    if (textEl && isLoading) {
        textEl.textContent = message;
    }
    if (badgeEl) {
        badgeEl.classList.toggle("hidden", !isLoading);
    }

    // Pengaman otomatis agar indikator tidak pernah terjebak tampil jika koneksi lambat/terputus
    if (isLoading) {
        AppState.mapLoadingTimerId = setTimeout(() => {
            if (badgeEl) badgeEl.classList.add("hidden");
            AppState.mapLoadingTimerId = null;
        }, 12000);
    }
}

function getEffectiveOrthophotoBounds(monthName) {
    const monthBoundsRaw = APP_CONFIG.orthophoto.boundsByMonth[monthName];
    if (AppState.orthophotoBounds && AppState.orthophotoBounds.isValid()) {
        return AppState.orthophotoBounds;
    }
    return monthBoundsRaw ? L.latLngBounds(monthBoundsRaw) : L.latLngBounds(APP_CONFIG.defaultBounds);
}

function createOrthophotoLayer(monthName) {
    const monthBoundsRaw = APP_CONFIG.orthophoto.boundsByMonth[monthName];
    if (!monthBoundsRaw) return null;

    const bounds = getEffectiveOrthophotoBounds(monthName);
    const tileUrl = `${APP_CONFIG.paths.orthophotoBase}/${encodePathSegmentSafe(monthName)}/{z}/{x}/{y}.png`;
    const layer = L.tileLayer(tileUrl, {
        pane: "orthophotoPane",
        tms: false,
        crossOrigin: "anonymous",
        minZoom: APP_CONFIG.orthophoto.minZoom,
        maxZoom: APP_CONFIG.orthophoto.maxZoom,
        minNativeZoom: APP_CONFIG.orthophoto.minNativeZoom,
        maxNativeZoom: APP_CONFIG.orthophoto.maxNativeZoom,
        bounds: bounds,
        opacity: AppState.orthoOpacity,
        keepBuffer: 1,
        updateWhenIdle: true,
        updateWhenZooming: false,
        errorTileUrl: APP_CONFIG.orthophoto.transparentTileUrl,
        attribution: `Orthophoto ${monthName} ${APP_CONFIG.yearLabel}`,
    });

    layer.on("loading", () => {
        if (AppState.layers.orthophoto === layer && AppState.layerVisibility.orthophoto) {
            setMapLoading(true, `Memuat orthophoto ${monthName} ${APP_CONFIG.yearLabel}...`);
        }
    });

    layer.on("load", () => {
        if (AppState.layers.orthophoto === layer) {
            setMapLoading(false);
        }
    });

    return layer;
}

function updateOrthophotoLayer(monthName) {
    const map = AppState.map;
    if (!map) return;

    // Hapus penuh layer orthophoto bulan sebelumnya dari peta & lepas event agar memori tidak menumpuk
    if (AppState.layers.orthophoto) {
        const prevLayer = AppState.layers.orthophoto;
        prevLayer.off("loading load");
        if (map.hasLayer(prevLayer)) {
            map.removeLayer(prevLayer);
        }
        AppState.layers.orthophoto = null;
    }
    setMapLoading(false);

    const nextLayer = createOrthophotoLayer(monthName);
    AppState.layers.orthophoto = nextLayer;

    if (nextLayer && AppState.layerVisibility.orthophoto) {
        nextLayer.addTo(map);
    }

    updateOrthoStatusUI();
}

function updateOrthoStatusUI() {
    const statusEl = document.getElementById("meta-ortho-status");
    if (!statusEl) return;

    statusEl.classList.remove("badge-ready", "badge-muted", "badge-error");
    if (!AppState.layers.orthophoto) {
        statusEl.textContent = "Tidak tersedia";
        statusEl.classList.add("badge-error");
    } else if (AppState.layerVisibility.orthophoto) {
        statusEl.textContent = "Aktif (Z14–19)";
        statusEl.classList.add("badge-ready");
    } else {
        statusEl.textContent = "Disembunyikan";
        statusEl.classList.add("badge-muted");
    }
}

/* ==========================================================================
   4. INTEGRASI DATA SPASIAL GEOJSON (NON-DESTRUKTIF)
   ========================================================================== */
function sanitizeGeoJSONByCorridor(geojson, bbox = APP_CONFIG.corridorFilterBBox) {
    const validFeatures = [];
    let emptyCount = 0;
    let outlierCount = 0;

    function collectCoords(coords, out) {
        if (!Array.isArray(coords) || coords.length === 0) return;
        if (typeof coords[0] === "number" && typeof coords[1] === "number") {
            out.push(coords);
            return;
        }
        for (const item of coords) {
            collectCoords(item, out);
        }
    }

    for (const feature of geojson.features || []) {
        if (!feature || !feature.geometry || !feature.geometry.coordinates) {
            emptyCount += 1;
            continue;
        }

        const pts = [];
        collectCoords(feature.geometry.coordinates, pts);
        if (pts.length === 0) {
            emptyCount += 1;
            continue;
        }

        const isAllInside = pts.every(
            ([lon, lat]) =>
                Number.isFinite(lon) &&
                Number.isFinite(lat) &&
                lon >= bbox.minLon &&
                lon <= bbox.maxLon &&
                lat >= bbox.minLat &&
                lat <= bbox.maxLat
        );

        if (isAllInside) {
            validFeatures.push(feature);
        } else {
            outlierCount += 1;
        }
    }

    return {
        geojson: {
            type: "FeatureCollection",
            features: validFeatures,
        },
        stats: {
            total: (geojson.features || []).length,
            valid: validFeatures.length,
            empty: emptyCount,
            outlier: outlierCount,
        },
    };
}

async function loadBatasAreaLayer() {
    try {
        const res = await fetch(APP_CONFIG.paths.batasArea);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const { geojson, stats } = sanitizeGeoJSONByCorridor(raw);

        console.info(
            `[batas_area.geojson] Valid: ${stats.valid}/${stats.total} fitur ` +
            `(disaring non-destruktif: ${stats.outlier} outlier, ${stats.empty} kosong)`
        );

        const haloLayer = L.geoJSON(geojson, {
            pane: "boundaryPane",
            renderer: AppState.boundaryCanvasRenderer,
            interactive: false,
            style: { color: "#0f172a", weight: 4.5, opacity: 0.45 },
        });

        const strokeLayer = L.geoJSON(geojson, {
            pane: "boundaryPane",
            renderer: AppState.boundaryCanvasRenderer,
            style: { color: "#f59e0b", weight: 2.5, opacity: 0.95, dashArray: "8, 5" },
            onEachFeature: (_feature, layer) => {
                layer.bindPopup(
                    `<div class="map-popup-title">Batas Area Penelitian</div>` +
                    `<div class="map-popup-row">${APP_CONFIG.projectName}</div>` +
                    `<div class="map-popup-row">Segmen STA 97+000 – 111+690</div>`
                );
            },
        });

        const group = L.layerGroup([haloLayer, strokeLayer]);
        AppState.layers.batasArea = group;

        if (AppState.layerVisibility.batasArea) {
            group.addTo(AppState.map);
        }

        const bounds = strokeLayer.getBounds();
        if (bounds.isValid()) {
            AppState.corridorBounds = bounds;
            // Bounding box batas_area.geojson + padding ~0.002° untuk membatasi request tile orthophoto
            AppState.orthophotoBounds = L.latLngBounds(
                [bounds.getSouth() - 0.002, bounds.getWest() - 0.002],
                [bounds.getNorth() + 0.002, bounds.getEast() + 0.002]
            );
        }
    } catch (err) {
        console.error("Gagal memuat batas_area.geojson:", err);
    }
}

async function loadCenterlineLayer() {
    try {
        const res = await fetch(APP_CONFIG.paths.centerline);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const { geojson, stats } = sanitizeGeoJSONByCorridor(raw);

        console.info(
            `[centerline.geojson] Valid: ${stats.valid}/${stats.total} fitur ` +
            `(disaring non-destruktif: ${stats.outlier} outlier, ${stats.empty} kosong)`
        );

        const haloLayer = L.geoJSON(geojson, {
            pane: "centerlinePane",
            renderer: AppState.centerlineCanvasRenderer,
            interactive: false,
            style: { color: "#ffffff", weight: 5, opacity: 0.7, lineCap: "round" },
        });

        const lineLayer = L.geoJSON(geojson, {
            pane: "centerlinePane",
            renderer: AppState.centerlineCanvasRenderer,
            style: { color: "#ef4444", weight: 2.8, opacity: 0.95, lineCap: "round" },
            onEachFeature: (feature, layer) => {
                const props = feature.properties || {};
                const cadLayer = props.Layer || "C-ROAD-CNTR-N";
                const handle = props.EntityHand ? ` · ID #${props.EntityHand}` : "";
                layer.bindPopup(
                    `<div class="map-popup-title">Centerline Trase Jalan Tol</div>` +
                    `<div class="map-popup-row">${APP_CONFIG.projectName}</div>` +
                    `<div class="map-popup-row">Layer: ${cadLayer}${handle}</div>`
                );
            },
        });

        const group = L.layerGroup([haloLayer, lineLayer]);
        AppState.layers.centerline = group;

        if (AppState.layerVisibility.centerline) {
            group.addTo(AppState.map);
        }

        const bounds = lineLayer.getBounds();
        if (bounds.isValid()) {
            AppState.corridorBounds = AppState.corridorBounds
                ? AppState.corridorBounds.extend(bounds)
                : bounds;
            AppState.map.fitBounds(AppState.corridorBounds, { padding: [24, 24] });
        }
    } catch (err) {
        console.error("Gagal memuat centerline.geojson:", err);
    }
}

/* ==========================================================================
   5. INTEGRASI MARKER PANORAMA & LEAFLET.MARKERCLUSTER (CACHED PER BULAN)
   ========================================================================== */
function createClusterGroup() {
    return L.markerClusterGroup({
        chunkedLoading: true,
        chunkInterval: 100,
        chunkDelay: 20,
        animateAddingMarkers: false,
        removeOutsideVisibleBounds: true,
        showCoverageOnHover: false,
        zoomToBoundsOnClick: true,
        spiderfyOnMaxZoom: true,
        maxClusterRadius: 45,
        disableClusteringAtZoom: 17,
        iconCreateFunction: (cluster) => {
            const count = cluster.getChildCount();
            let tierClass = "pano-cluster-sm";
            let size = 34;

            if (count >= 100) {
                tierClass = "pano-cluster-lg";
                size = 44;
            } else if (count >= 25) {
                tierClass = "pano-cluster-md";
                size = 38;
            }

            return L.divIcon({
                html: `<div class="pano-cluster-badge">${count}</div>`,
                className: `pano-cluster ${tierClass}`,
                iconSize: L.point(size, size),
            });
        },
    });
}

function createPanoramaMarkerIcon(isSelected = false) {
    return L.divIcon({
        html: '<span class="pano-marker-dot"></span>',
        className: isSelected ? "pano-marker-wrapper is-selected" : "pano-marker-wrapper",
        iconSize: [22, 22],
        iconAnchor: [11, 11],
    });
}

function formatStaLabel(staMeters) {
    if (!Number.isFinite(Number(staMeters))) return "—";
    const num = Math.round(Number(staMeters));
    const km = Math.floor(num / 1000);
    const rem = String(num % 1000).padStart(3, "0");
    return `STA ${km}+${rem}`;
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getAvailableMonthsForPoint(namaFoto) {
    const set = AppState.monthsByPointName.get(namaFoto);
    if (!set) return [];
    return APP_CONFIG.months.filter((m) => set.has(m));
}

function buildMarkerPopupNode(feature, monthName) {
    const props = feature.properties || {};
    const [lon, lat] = feature.geometry.coordinates;
    const namaFoto = props.Nama_Foto || "Tanpa Nama";
    const sisi = props.Sisi || "—";
    const offset = props.Offset_m !== undefined && props.Offset_m !== null ? `${props.Offset_m} m` : "—";
    const azimut = props.Azimut !== undefined && props.Azimut !== null ? `${props.Azimut}°` : "—";
    const availMonths = getAvailableMonthsForPoint(namaFoto);
    const availText = availMonths.length > 0
        ? availMonths.map((m) => APP_CONFIG.monthShortLabels[m] || m).join(", ")
        : "—";

    const container = document.createElement("div");
    container.innerHTML =
        `<div class="map-popup-title">${escapeHtml(namaFoto)}</div>` +
        `<div class="map-popup-grid">` +
        `  <span class="lbl">Periode</span><span class="val">${escapeHtml(monthName)} ${APP_CONFIG.yearLabel}</span>` +
        `  <span class="lbl">Stasiun</span><span class="val">${escapeHtml(formatStaLabel(props.STA_m))}</span>` +
        `  <span class="lbl">Sisi / Offset</span><span class="val">${escapeHtml(sisi)} (${escapeHtml(offset)})</span>` +
        `  <span class="lbl">Azimut</span><span class="val">${escapeHtml(azimut)}</span>` +
        `  <span class="lbl">Tersedia (${availMonths.length} bln)</span><span class="val">${escapeHtml(availText)}</span>` +
        `  <span class="lbl">Koordinat</span><span class="val">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>` +
        `</div>`;

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "map-popup-action-btn";
    openBtn.textContent = "Buka Panorama 360°";
    openBtn.addEventListener("click", () => {
        openPanoramaForFeature(feature, monthName);
    });
    container.appendChild(openBtn);

    return container;
}

function setSelectedMarker(marker, feature) {
    if (AppState.selectedMarker && AppState.selectedMarker !== marker) {
        AppState.selectedMarker.setIcon(createPanoramaMarkerIcon(false));
        AppState.selectedMarker.setZIndexOffset(0);
    }

    AppState.selectedMarker = marker;
    AppState.selectedFeature = feature;

    if (marker) {
        marker.setIcon(createPanoramaMarkerIcon(true));
        marker.setZIndexOffset(1000);
    }
}

/**
 * Membangun (atau mengambil dari cache) cluster group marker untuk bulan tertentu.
 * Mempercepat pergantian periode & History Auto-Play menjadi instan (< 5 ms).
 */
function getOrBuildMonthCluster(monthName) {
    if (AppState.clusterCache[monthName]) {
        return AppState.clusterCache[monthName];
    }

    const monthPhotos = (AppState.panoramaIndex.data && AppState.panoramaIndex.data[monthName]) || {};
    const group = createClusterGroup();
    const markersByName = new Map();
    const markersToAdd = [];

    for (const feature of AppState.panoramaGeoJSON.features) {
        const props = feature.properties || {};
        const namaFoto = props.Nama_Foto;
        if (!namaFoto || !monthPhotos[namaFoto]) continue;

        const [lon, lat] = feature.geometry.coordinates;
        const marker = L.marker([lat, lon], {
            icon: createPanoramaMarkerIcon(false),
            keyboard: true,
            title: namaFoto,
        });

        marker.bindTooltip(namaFoto, {
            direction: "top",
            offset: [0, -10],
            opacity: 0.95,
            className: "pano-tooltip",
        });

        marker.bindPopup(() => buildMarkerPopupNode(feature, monthName), {
            maxWidth: 270,
        });

        marker.on("click", () => {
            handlePanoramaMarkerClick(marker, feature, monthName);
        });

        markersByName.set(namaFoto, { marker, feature });
        markersToAdd.push(marker);
    }

    group.addLayers(markersToAdd);
    const entry = { group, markersByName, count: markersToAdd.length };
    AppState.clusterCache[monthName] = entry;
    return entry;
}

function renderPanoramaMarkersForMonth(monthName) {
    if (!AppState.map || !AppState.panoramaGeoJSON || !AppState.panoramaIndex) {
        return;
    }

    const prevFeature = AppState.selectedFeature;

    // Bersihkan sorotan marker pada bulan sebelumnya & lepas cluster bulan sebelumnya
    if (AppState.selectedMarker) {
        AppState.selectedMarker.setIcon(createPanoramaMarkerIcon(false));
        AppState.selectedMarker.setZIndexOffset(0);
    }
    if (AppState.layers.panoramaCluster && AppState.map.hasLayer(AppState.layers.panoramaCluster)) {
        AppState.map.removeLayer(AppState.layers.panoramaCluster);
    }

    AppState.selectedMarker = null;
    AppState.selectedFeature = null;

    const cached = getOrBuildMonthCluster(monthName);
    AppState.layers.panoramaCluster = cached.group;
    AppState.activeMarkersByName = cached.markersByName;
    AppState.activeMarkerCount = cached.count;

    if (AppState.layerVisibility.panorama) {
        cached.group.addTo(AppState.map);
    }

    // Sinkronisasi History pada panel panorama yang sedang terbuka (pertahankan sudut pandang kamera)
    const panel = document.getElementById("panorama-panel");
    const isPanelOpen = panel && !panel.classList.contains("collapsed");
    if (isPanelOpen && prevFeature && prevFeature.properties) {
        const prevName = prevFeature.properties.Nama_Foto;
        const matchedPrev = prevName ? cached.markersByName.get(prevName) : null;
        if (matchedPrev) {
            setSelectedMarker(matchedPrev.marker, matchedPrev.feature);
            openPanoramaForFeature(matchedPrev.feature, monthName, { preserveView: true });
        } else {
            AppState.selectedFeature = prevFeature;
            openPanoramaForFeature(prevFeature, monthName, { preserveView: true });
        }
    }

    updatePeriodSummaryUI();
}

async function loadTitikPanoramaGeoJSON() {
    try {
        const res = await fetch(APP_CONFIG.paths.titikPanorama);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.json();
        const { geojson, stats } = sanitizeGeoJSONByCorridor(raw);
        AppState.panoramaGeoJSON = geojson;

        AppState.featureByName.clear();
        for (const ft of geojson.features) {
            const name = ft.properties && ft.properties.Nama_Foto;
            if (name) {
                AppState.featureByName.set(name, ft);
            }
        }
        console.info(
            `[titik_panorama.geojson] Dimuat: ${stats.valid}/${stats.total} titik valid (EPSG:4326)`
        );
    } catch (err) {
        console.error("Gagal memuat titik_panorama.geojson:", err);
    }
}

/* ==========================================================================
   6. INTEGRASI PANNELLUM 360° & RIWAYAT LINTAS BULAN
   ========================================================================== */
function resolvePanoramaEntry(monthName, namaFoto) {
    const idx = AppState.panoramaIndex;
    if (!idx || !idx.data || !idx.data[monthName]) {
        return null;
    }
    const relPath = idx.data[monthName][namaFoto];
    if (!relPath) {
        return null;
    }
    return {
        month: monthName,
        namaFoto: namaFoto,
        relativePath: relPath,
        url: buildSafePanoramaUrl(monthName, relPath),
    };
}

function captureCurrentCameraView() {
    if (!AppState.panoViewer) return null;
    try {
        return {
            yaw: AppState.panoViewer.getYaw(),
            pitch: AppState.panoViewer.getPitch(),
            hfov: AppState.panoViewer.getHfov(),
        };
    } catch (_err) {
        return null;
    }
}

function destroyPanoramaViewer() {
    const viewerEl = document.getElementById("panorama-viewer");
    const existingCanvases = viewerEl ? Array.from(viewerEl.querySelectorAll("canvas")) : [];

    if (AppState.panoViewer) {
        try {
            AppState.panoViewer.destroy();
        } catch (err) {
            console.warn("Peringatan saat destroy Pannellum viewer:", err);
        }
        AppState.panoViewer = null;
    }

    // Pastikan konteks WebGL dilepas tuntas agar tidak pernah menumpuk saat buka-tutup banyak titik
    for (const canvas of existingCanvases) {
        try {
            const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
            const ext = gl && gl.getExtension("WEBGL_lose_context");
            if (ext) ext.loseContext();
        } catch (_err) {
            // abaikan jika konteks sudah dilepas oleh viewer.destroy()
        }
    }

    if (viewerEl) {
        viewerEl.innerHTML = "";
        viewerEl.classList.add("hidden");
    }
}

function setPanoramaLoading(isLoading, message = "Memuat panorama 360°...") {
    const loadingEl = document.getElementById("panorama-loading");
    const textEl = document.getElementById("panorama-loading-text");
    if (textEl) textEl.textContent = message;
    if (loadingEl) loadingEl.classList.toggle("hidden", !isLoading);
}

function showPanoramaEmptyState({ title, message, hint = "", isWarning = false }) {
    destroyPanoramaViewer();
    setPanoramaLoading(false);

    const emptyEl = document.getElementById("panorama-empty");
    const iconEl = document.getElementById("panorama-empty-icon");
    const titleEl = document.getElementById("panorama-empty-title");
    const msgEl = document.getElementById("panorama-empty-msg");
    const hintEl = document.getElementById("panorama-empty-hint");

    if (iconEl) iconEl.classList.toggle("is-warning", isWarning);
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (hintEl) {
        hintEl.textContent = hint;
        hintEl.classList.toggle("hidden", !hint);
    }
    if (emptyEl) emptyEl.classList.remove("hidden");
}

function renderPointHistoryBar(namaFoto, activeMonth) {
    const barEl = document.getElementById("pano-history-bar");
    const pillsEl = document.getElementById("pano-history-pills");
    if (!barEl || !pillsEl) return;

    if (!namaFoto) {
        barEl.classList.add("hidden");
        return;
    }

    const availSet = AppState.monthsByPointName.get(namaFoto) || new Set();
    pillsEl.innerHTML = "";

    for (const monthName of APP_CONFIG.months) {
        const isAvailable = availSet.has(monthName);
        const isCurrent = monthName === activeMonth;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pano-month-btn";
        if (isCurrent) {
            btn.classList.add("is-current");
        } else if (isAvailable) {
            btn.classList.add("is-available");
        } else {
            btn.classList.add("is-unavailable");
        }

        btn.title = isAvailable
            ? `Lihat titik ${namaFoto} pada ${monthName} ${APP_CONFIG.yearLabel}`
            : `Foto ${namaFoto} belum tersedia pada ${monthName} ${APP_CONFIG.yearLabel}`;

        const dot = document.createElement("span");
        dot.className = "pano-month-dot";
        btn.appendChild(dot);

        const lbl = document.createElement("span");
        lbl.textContent = APP_CONFIG.monthShortLabels[monthName] || monthName;
        btn.appendChild(lbl);

        btn.addEventListener("click", () => {
            stopHistoryAutoplay();
            setActiveMonth(monthName);
        });

        pillsEl.appendChild(btn);
    }

    barEl.classList.remove("hidden");
}

function updatePanoramaPanelMeta(feature, monthName) {
    const props = feature.properties || {};
    const [lon, lat] = feature.geometry.coordinates;
    const namaFoto = props.Nama_Foto || "Tanpa Nama";

    const titleEl = document.getElementById("pano-title");
    const subEl = document.getElementById("pano-subtitle");
    const footerEl = document.getElementById("panorama-footer");

    if (titleEl) titleEl.textContent = `Panorama ${namaFoto}`;
    if (subEl) subEl.textContent = `Periode ${monthName} ${APP_CONFIG.yearLabel} · ${formatStaLabel(props.STA_m)}`;

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };
    setTxt("pano-meta-id", namaFoto);
    setTxt("pano-meta-month", `${monthName} ${APP_CONFIG.yearLabel}`);
    setTxt("pano-meta-side", `${props.Sisi || "—"} (${props.Offset_m ?? "—"} m)`);
    setTxt("pano-meta-coord", `${lat.toFixed(5)}, ${lon.toFixed(5)}`);

    renderPointHistoryBar(namaFoto, monthName);
    if (footerEl) footerEl.classList.remove("hidden");
}

async function openPanoramaForFeature(feature, monthName, options = {}) {
    const props = feature.properties || {};
    const namaFoto = props.Nama_Foto;

    const shouldKeepView = Boolean(options.preserveView && AppState.activePanoName === namaFoto);
    const savedView = shouldKeepView ? captureCurrentCameraView() : null;

    AppState.activePanoName = namaFoto || null;
    updatePanoramaPanelMeta(feature, monthName);
    togglePanoramaPanel(true);

    const loadToken = ++AppState.panoLoadToken;
    destroyPanoramaViewer();

    if (!namaFoto) {
        showPanoramaEmptyState({
            title: "Identitas Titik Tidak Tersedia",
            message: "Fitur titik ini tidak memiliki atribut Nama_Foto yang valid.",
            isWarning: true,
        });
        return;
    }

    const entry = resolvePanoramaEntry(monthName, namaFoto);
    if (!entry) {
        const availMonths = getAvailableMonthsForPoint(namaFoto);
        const hintText = availMonths.length > 0
            ? `Foto titik ini tersedia pada: ${availMonths.join(", ")} (klik bulan di bilah Riwayat Titik di atas).`
            : "Titik ini belum memiliki data foto panorama pada periode April–November 2026.";

        showPanoramaEmptyState({
            title: "Panorama Belum Tersedia",
            message: `Foto panorama untuk titik "${namaFoto}" belum tersedia pada periode ${monthName} ${APP_CONFIG.yearLabel}.`,
            hint: hintText,
            isWarning: true,
        });
        return;
    }

    const emptyEl = document.getElementById("panorama-empty");
    const viewerEl = document.getElementById("panorama-viewer");
    if (emptyEl) emptyEl.classList.add("hidden");
    setPanoramaLoading(true, `Memuat panorama ${namaFoto} (${monthName} ${APP_CONFIG.yearLabel})...`);

    if (typeof pannellum === "undefined") {
        showPanoramaEmptyState({
            title: "Library Pannellum Belum Termuat",
            message: "Pastikan koneksi internet aktif untuk memuat CDN Pannellum 2.5.6.",
            isWarning: true,
        });
        return;
    }

    if (viewerEl) viewerEl.classList.remove("hidden");

    requestAnimationFrame(() => {
        if (loadToken !== AppState.panoLoadToken) return;

        try {
            const viewer = pannellum.viewer("panorama-viewer", {
                type: "equirectangular",
                panorama: entry.url,
                crossOrigin: "anonymous",
                autoLoad: true,
                showControls: true,
                showFullscreenCtrl: true,
                showZoomCtrl: true,
                compass: false,
                hfov: savedView ? savedView.hfov : 100,
                minHfov: 40,
                maxHfov: 120,
                pitch: savedView ? savedView.pitch : 0,
                yaw: savedView ? savedView.yaw : 0,
                haov: 360,
                vaov: 180,
                vOffset: 0,
                strings: {
                    loadingLabel: "Merender panorama 360°...",
                    loadButtonLabel: "Muat Panorama 360°",
                    fileAccessError: "Foto panorama tidak dapat diakses.",
                    noPanoramaError: "Foto panorama belum tersedia.",
                    genericWebGLError: "Browser tidak mendukung WebGL untuk menampilkan panorama 360°.",
                },
            });

            viewer.on("load", () => {
                if (loadToken !== AppState.panoLoadToken) return;
                setPanoramaLoading(false);
                viewer.resize();
            });

            viewer.on("error", (errMsg) => {
                if (loadToken !== AppState.panoLoadToken) return;
                console.error("[Pannellum] Error render:", errMsg);
                showPanoramaEmptyState({
                    title: "Gagal Menampilkan Panorama",
                    message: `Terjadi kendala saat merender panorama "${namaFoto}" (${monthName} ${APP_CONFIG.yearLabel}).`,
                    hint: String(errMsg || ""),
                    isWarning: true,
                });
            });

            AppState.panoViewer = viewer;
            setTimeout(() => {
                if (AppState.panoViewer === viewer) {
                    viewer.resize();
                }
            }, 260);
        } catch (err) {
            console.error("[Pannellum] Gagal inisialisasi:", err);
            showPanoramaEmptyState({
                title: "Gagal Menginisialisasi Viewer",
                message: "Terjadi kesalahan saat memulai Pannellum pada browser Anda.",
                isWarning: true,
            });
        }
    });
}

function handlePanoramaMarkerClick(marker, feature, monthName) {
    stopHistoryAutoplay();
    setSelectedMarker(marker, feature);
    openPanoramaForFeature(feature, monthName, { preserveView: false });
}

function toggleOverlayLayer(key, isVisible) {
    AppState.layerVisibility[key] = isVisible;
    const map = AppState.map;
    if (!map) return;

    const layerMap = {
        orthophoto: AppState.layers.orthophoto,
        centerline: AppState.layers.centerline,
        batasArea: AppState.layers.batasArea,
        panorama: AppState.layers.panoramaCluster,
    };

    const targetLayer = layerMap[key];
    if (targetLayer) {
        if (isVisible && !map.hasLayer(targetLayer)) {
            targetLayer.addTo(map);
        } else if (!isVisible && map.hasLayer(targetLayer)) {
            map.removeLayer(targetLayer);
        }
    }

    if (key === "orthophoto") {
        if (!isVisible) setMapLoading(false);
        updateOrthoStatusUI();
    }
}

/* ==========================================================================
   7. PENGELOLAAN HISTORY, DROPDOWN PERIODE, TIMELINE SLIDER & AUTOPLAY
   ========================================================================== */
function initPeriodControls() {
    const periodSelect = document.getElementById("period-select");
    if (periodSelect) {
        periodSelect.innerHTML = "";
        for (const monthName of APP_CONFIG.months) {
            const option = document.createElement("option");
            option.value = monthName;
            option.textContent = `${monthName} ${APP_CONFIG.yearLabel}`;
            periodSelect.appendChild(option);
        }
    }

    const slider = document.getElementById("history-slider");
    if (slider) {
        slider.min = "0";
        slider.max = String(Math.max(0, APP_CONFIG.months.length - 1));
    }
}

function setActiveMonth(monthName) {
    if (!APP_CONFIG.months.includes(monthName)) return;
    AppState.activeMonth = monthName;

    const headerMonth = document.getElementById("header-active-month");
    if (headerMonth) {
        headerMonth.textContent = `${monthName} ${APP_CONFIG.yearLabel}`;
    }

    const periodSelect = document.getElementById("period-select");
    if (periodSelect && periodSelect.value !== monthName) {
        periodSelect.value = monthName;
    }

    const idx = APP_CONFIG.months.indexOf(monthName);
    const slider = document.getElementById("history-slider");
    if (slider) {
        slider.max = String(Math.max(0, APP_CONFIG.months.length - 1));
        slider.value = String(idx);
    }

    const prevBtn = document.getElementById("btn-prev-month");
    const nextBtn = document.getElementById("btn-next-month");
    if (prevBtn) prevBtn.disabled = idx <= 0;
    if (nextBtn) nextBtn.disabled = idx >= APP_CONFIG.months.length - 1;

    updateOrthophotoLayer(monthName);
    renderPanoramaMarkersForMonth(monthName);
    updatePeriodSummaryUI();

    const searchInput = document.getElementById("sta-search-input");
    if (searchInput && searchInput.value.trim()) {
        renderStaSearchResults(searchInput.value);
    }
}

function updatePlayButtonUI(isPlaying) {
    const btn = document.getElementById("btn-play-history");
    const icon = document.getElementById("play-history-icon");
    const lbl = document.getElementById("play-history-label");
    if (!btn) return;

    btn.classList.toggle("is-playing", isPlaying);
    if (icon) icon.textContent = isPlaying ? "⏸" : "▶";
    if (lbl) lbl.textContent = isPlaying ? "Jeda" : "Putar";
}

function stopHistoryAutoplay() {
    if (AppState.historyTimerId !== null) {
        clearInterval(AppState.historyTimerId);
        AppState.historyTimerId = null;
    }
    updatePlayButtonUI(false);
}

function toggleHistoryAutoplay() {
    if (AppState.historyTimerId !== null) {
        stopHistoryAutoplay();
        return;
    }

    const currentIdx = APP_CONFIG.months.indexOf(AppState.activeMonth);
    if (currentIdx >= APP_CONFIG.months.length - 1) {
        setActiveMonth(APP_CONFIG.months[0]);
    }

    updatePlayButtonUI(true);
    AppState.historyTimerId = setInterval(() => {
        const idx = APP_CONFIG.months.indexOf(AppState.activeMonth);
        if (idx < APP_CONFIG.months.length - 1) {
            setActiveMonth(APP_CONFIG.months[idx + 1]);
        } else {
            stopHistoryAutoplay();
        }
    }, APP_CONFIG.historyPlayIntervalMs);
}

function updatePeriodSummaryUI() {
    const countEl = document.getElementById("meta-pano-count");
    if (!countEl) return;

    if (AppState.panoramaGeoJSON && AppState.panoramaIndex) {
        countEl.textContent = `${AppState.activeMarkerCount} titik`;
    } else if (AppState.panoramaIndex && AppState.panoramaIndex.summary[AppState.activeMonth]) {
        const s = AppState.panoramaIndex.summary[AppState.activeMonth];
        countEl.textContent = `${s.unique_points} foto`;
    } else {
        countEl.textContent = "Memuat...";
    }
}

/* ==========================================================================
   8. PENCARIAN CEPAT TITIK STA / Nama_Foto (DEBOUNCED)
   ========================================================================== */
function renderStaSearchResults(rawQuery) {
    const listEl = document.getElementById("sta-search-results");
    if (!listEl) return;

    const query = rawQuery.trim().toLowerCase();
    if (!query || AppState.featureByName.size === 0) {
        listEl.innerHTML = "";
        listEl.classList.add("hidden");
        return;
    }

    const activeMonth = AppState.activeMonth;
    const matches = [];

    for (const [name, feature] of AppState.featureByName.entries()) {
        if (name.toLowerCase().includes(query)) {
            const availMonths = getAvailableMonthsForPoint(name);
            const hasInActive = availMonths.includes(activeMonth);
            matches.push({ name, feature, availMonths, hasInActive });
        }
    }

    matches.sort((a, b) => {
        if (a.hasInActive !== b.hasInActive) return a.hasInActive ? -1 : 1;
        if (a.availMonths.length !== b.availMonths.length) return b.availMonths.length - a.availMonths.length;
        return a.name.localeCompare(b.name);
    });

    const topMatches = matches.slice(0, 8);
    const fragment = document.createDocumentFragment();

    if (topMatches.length === 0) {
        const emptyLi = document.createElement("li");
        emptyLi.className = "search-result-empty";
        emptyLi.textContent = `Titik "${rawQuery.trim()}" tidak ditemukan.`;
        fragment.appendChild(emptyLi);
    } else {
        for (const item of topMatches) {
            const li = document.createElement("li");
            li.className = "search-result-item";
            li.setAttribute("role", "option");

            const nameSpan = document.createElement("span");
            nameSpan.className = "search-result-name";
            nameSpan.textContent = item.name;
            li.appendChild(nameSpan);

            const badges = document.createElement("span");
            badges.className = "search-result-badges";

            const statusTag = document.createElement("span");
            statusTag.className = item.hasInActive ? "sr-tag sr-tag-active" : "sr-tag sr-tag-other";
            statusTag.textContent = item.hasInActive
                ? APP_CONFIG.monthShortLabels[activeMonth]
                : `${item.availMonths.length} bln`;
            badges.appendChild(statusTag);

            li.appendChild(badges);
            li.addEventListener("click", () => focusAndOpenPointByName(item.name));
            fragment.appendChild(li);
        }
    }

    listEl.innerHTML = "";
    listEl.appendChild(fragment);
    listEl.classList.remove("hidden");
}

function focusAndOpenPointByName(namaFoto) {
    stopHistoryAutoplay();

    const feature = AppState.featureByName.get(namaFoto);
    if (!feature) return;

    const listEl = document.getElementById("sta-search-results");
    const inputEl = document.getElementById("sta-search-input");
    if (listEl) listEl.classList.add("hidden");
    if (inputEl) inputEl.value = namaFoto;

    const [lon, lat] = feature.geometry.coordinates;
    const activeEntry = AppState.activeMarkersByName.get(namaFoto);

    if (activeEntry && AppState.layers.panoramaCluster && AppState.layerVisibility.panorama) {
        AppState.layers.panoramaCluster.zoomToShowLayer(activeEntry.marker, () => {
            AppState.map.setView([lat, lon], Math.max(AppState.map.getZoom(), 18), { animate: true });
            setSelectedMarker(activeEntry.marker, activeEntry.feature);
            activeEntry.marker.openPopup();
            openPanoramaForFeature(activeEntry.feature, AppState.activeMonth, { preserveView: false });
        });
    } else {
        AppState.map.setView([lat, lon], Math.max(AppState.map.getZoom(), 18), { animate: true });
        setSelectedMarker(null, feature);
        openPanoramaForFeature(feature, AppState.activeMonth, { preserveView: false });
    }
}

/* ==========================================================================
   9. MEMUAT INDEKS PANORAMA (05_WEBGIS/data/panorama_index.json)
   ========================================================================== */
async function loadPanoramaIndex() {
    if (AppState.panoramaIndex) {
        return AppState.panoramaIndex;
    }
    const countEl = document.getElementById("meta-pano-count");
    try {
        const res = await fetch(APP_CONFIG.paths.panoramaIndex);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const idxData = await res.json();
        AppState.panoramaIndex = idxData;

        AppState.monthsByPointName.clear();
        for (const monthName of APP_CONFIG.months) {
            const monthMap = (idxData.data && idxData.data[monthName]) || {};
            for (const pointName of Object.keys(monthMap)) {
                if (!AppState.monthsByPointName.has(pointName)) {
                    AppState.monthsByPointName.set(pointName, new Set());
                }
                AppState.monthsByPointName.get(pointName).add(monthName);
            }
        }
        return idxData;
    } catch (err) {
        console.warn("Indeks panorama belum termuat:", err);
        if (countEl) countEl.textContent = "Belum tersedia";
        return null;
    }
}

/* ==========================================================================
   10. HELPER URL ENCODING AMAN UNTUK '+', SPASI, DAN TANDA PISAH (ANTI DOUBLE-ENCODE)
   ========================================================================== */
function encodePathSegmentSafe(segment) {
    let decoded = segment;
    try {
        decoded = decodeURIComponent(segment);
    } catch (_err) {
        decoded = segment;
    }
    return encodeURIComponent(decoded);
}

function buildSafePanoramaUrl(monthName, relativeSubPath) {
    const base = APP_CONFIG.paths.panoramaOptimizedBase.replace(/\/+$/, "");
    const encodedMonth = encodePathSegmentSafe(monthName);
    const encodedSegments = relativeSubPath
        .split("/")
        .filter((seg) => seg.length > 0)
        .map((seg) => encodePathSegmentSafe(seg))
        .join("/");
    return `${base}/${encodedMonth}/${encodedSegments}`;
}

/* ==========================================================================
   11. INTERAKSI PANEL SIDEBAR, PANORAMA DRAWER, & KONTROL UI
   ========================================================================== */
function refreshViewportSizes() {
    if (AppState.map) {
        AppState.map.invalidateSize();
    }
    if (AppState.panoViewer) {
        try {
            AppState.panoViewer.resize();
        } catch (_err) {
            // abaikan
        }
    }
    setTimeout(() => {
        if (AppState.map) AppState.map.invalidateSize();
        if (AppState.panoViewer) {
            try {
                AppState.panoViewer.resize();
            } catch (_err) {
                // abaikan
            }
        }
    }, 260);
}

function togglePanoramaPanel(forceState) {
    const panel = document.getElementById("panorama-panel");
    const toggleBtn = document.getElementById("btn-toggle-panorama");
    if (!panel || !toggleBtn) return;

    const shouldOpen = typeof forceState === "boolean"
        ? forceState
        : panel.classList.contains("collapsed");

    panel.classList.toggle("collapsed", !shouldOpen);
    toggleBtn.classList.toggle("active", shouldOpen);
    toggleBtn.setAttribute("aria-expanded", String(shouldOpen));

    if (!shouldOpen) {
        panel.classList.remove("expanded");
        AppState.panoLoadToken += 1;
        destroyPanoramaViewer();
        setPanoramaLoading(false);
    }

    refreshViewportSizes();
}

function warnIfFileProtocol() {
    if (window.location.protocol !== "file:") return;
    console.error(
        "WebGIS dibuka melalui file://. Jalankan local HTTP server dari root WEBGIS_MONITORING_TOL " +
        "(contoh: python -m http.server 8000) lalu buka http://localhost:8000/"
    );
    showPanoramaEmptyState({
        title: "Jalankan Melalui Local Server",
        message: "Browser memblokir pemuatan GeoJSON & panorama via protokol file://. Jalankan 'python -m http.server 8000' dari folder WEBGIS_MONITORING_TOL lalu buka http://localhost:8000/.",
        isWarning: true,
    });
    togglePanoramaPanel(true);
}

function initUIEvents() {
    const sidebar = document.getElementById("sidebar");
    const btnSidebar = document.getElementById("btn-toggle-sidebar");
    if (sidebar && btnSidebar) {
        btnSidebar.addEventListener("click", () => {
            const isCollapsed = sidebar.classList.toggle("collapsed");
            btnSidebar.setAttribute("aria-expanded", String(!isCollapsed));
            refreshViewportSizes();
        });
    }

    const btnPano = document.getElementById("btn-toggle-panorama");
    const btnClosePano = document.getElementById("btn-close-panorama");
    const btnExpandPano = document.getElementById("btn-expand-panorama");

    if (btnPano) btnPano.addEventListener("click", () => togglePanoramaPanel());
    if (btnClosePano) btnClosePano.addEventListener("click", () => togglePanoramaPanel(false));
    if (btnExpandPano) {
        btnExpandPano.addEventListener("click", () => {
            const panel = document.getElementById("panorama-panel");
            if (panel && !panel.classList.contains("collapsed")) {
                panel.classList.toggle("expanded");
                refreshViewportSizes();
            }
        });
    }

    const btnReset = document.getElementById("btn-reset-view");
    if (btnReset) {
        btnReset.addEventListener("click", () => {
            const targetBounds = AppState.corridorBounds || APP_CONFIG.defaultBounds;
            AppState.map.fitBounds(targetBounds, { padding: [24, 24] });
        });
    }

    document.querySelectorAll('input[name="basemap"]').forEach((radio) => {
        radio.addEventListener("change", (e) => switchBasemap(e.target.value));
    });

    const bindToggle = (id, key) => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener("change", (e) => toggleOverlayLayer(key, e.target.checked));
        }
    };
    bindToggle("layer-orthophoto", "orthophoto");
    bindToggle("layer-centerline", "centerline");
    bindToggle("layer-batas-area", "batasArea");
    bindToggle("layer-panorama", "panorama");

    const periodSelect = document.getElementById("period-select");
    if (periodSelect) {
        periodSelect.addEventListener("change", (e) => {
            stopHistoryAutoplay();
            setActiveMonth(e.target.value);
        });
    }

    const historySlider = document.getElementById("history-slider");
    if (historySlider) {
        historySlider.addEventListener("input", (e) => {
            stopHistoryAutoplay();
            const idx = Number(e.target.value);
            if (APP_CONFIG.months[idx]) {
                setActiveMonth(APP_CONFIG.months[idx]);
            }
        });
    }

    const playBtn = document.getElementById("btn-play-history");
    if (playBtn) {
        playBtn.addEventListener("click", () => toggleHistoryAutoplay());
    }

    const prevBtn = document.getElementById("btn-prev-month");
    const nextBtn = document.getElementById("btn-next-month");
    if (prevBtn) {
        prevBtn.addEventListener("click", () => {
            stopHistoryAutoplay();
            const idx = APP_CONFIG.months.indexOf(AppState.activeMonth);
            if (idx > 0) setActiveMonth(APP_CONFIG.months[idx - 1]);
        });
    }
    if (nextBtn) {
        nextBtn.addEventListener("click", () => {
            stopHistoryAutoplay();
            const idx = APP_CONFIG.months.indexOf(AppState.activeMonth);
            if (idx < APP_CONFIG.months.length - 1) setActiveMonth(APP_CONFIG.months[idx + 1]);
        });
    }

    // Pencarian STA dengan debounce 120 ms agar mengetik tetap sangat ringan
    const searchInput = document.getElementById("sta-search-input");
    if (searchInput) {
        searchInput.addEventListener("input", (e) => {
            const val = e.target.value;
            clearTimeout(AppState.searchDebounceId);
            AppState.searchDebounceId = setTimeout(() => renderStaSearchResults(val), APP_CONFIG.searchDebounceMs);
        });
        searchInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                clearTimeout(AppState.searchDebounceId);
                renderStaSearchResults(searchInput.value);
                const firstItem = document.querySelector("#sta-search-results .search-result-item .search-result-name");
                if (firstItem) focusAndOpenPointByName(firstItem.textContent);
            } else if (e.key === "Escape") {
                const listEl = document.getElementById("sta-search-results");
                if (listEl) listEl.classList.add("hidden");
            }
        });
    }

    document.addEventListener("click", (e) => {
        const searchWrap = document.querySelector(".search-box-wrap");
        const listEl = document.getElementById("sta-search-results");
        if (searchWrap && listEl && !searchWrap.contains(e.target)) {
            listEl.classList.add("hidden");
        }
    });

    document.addEventListener("keydown", (e) => {
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if (e.key === "ArrowLeft") {
            const idx = APP_CONFIG.months.indexOf(AppState.activeMonth);
            if (idx > 0) {
                stopHistoryAutoplay();
                setActiveMonth(APP_CONFIG.months[idx - 1]);
            }
        } else if (e.key === "ArrowRight") {
            const idx = APP_CONFIG.months.indexOf(AppState.activeMonth);
            if (idx < APP_CONFIG.months.length - 1) {
                stopHistoryAutoplay();
                setActiveMonth(APP_CONFIG.months[idx + 1]);
            }
        }
    });

    const opacityInput = document.getElementById("ortho-opacity");
    const opacityVal = document.getElementById("ortho-opacity-val");
    if (opacityInput && opacityVal) {
        opacityInput.addEventListener("input", (e) => {
            const pct = Number(e.target.value);
            opacityVal.textContent = `${pct}%`;
            AppState.orthoOpacity = pct / 100;
            if (AppState.layers.orthophoto) {
                AppState.layers.orthophoto.setOpacity(AppState.orthoOpacity);
            }
        });
    }

    window.addEventListener("resize", () => refreshViewportSizes());
    window.addEventListener("beforeunload", () => {
        stopHistoryAutoplay();
        destroyPanoramaViewer();
    });
}

/* ==========================================================================
   BOOTSTRAPPING APLIKASI
   ========================================================================== */
document.addEventListener("DOMContentLoaded", async () => {
    initMap();
    initPeriodControls();
    initUIEvents();
    warnIfFileProtocol();

    // Muat GeoJSON (termasuk batas_area.geojson untuk bounds orthophoto) & indeks panorama terlebih dahulu
    await Promise.all([
        loadBatasAreaLayer(),
        loadCenterlineLayer(),
        loadTitikPanoramaGeoJSON(),
        loadPanoramaIndex(),
    ]);

    // Aktifkan bulan awal setelah bounds batas_area & indeks panorama siap agar tidak ada request tile berlebih
    setActiveMonth(APP_CONFIG.defaultMonth);
});
