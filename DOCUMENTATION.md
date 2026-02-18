# Agricultural Field Analysis - POC Technical Documentation

**Version:** 2.0  
**Date:** February 2026  
**Stack:** Next.js 14 + React 18 + TypeScript + Tailwind CSS + Python/FastAPI (SAM 2 Server)  
**AI Engine:** Google Gemini 3 Flash Preview / Gemini 2.5 Flash-Lite  
**Segmentation:** Meta SAM 2.1 (hiera_tiny, CPU)  
**Satellite Data:** Copernicus Data Space Ecosystem (CDSE) Sentinel Hub APIs  

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture](#2-architecture)
3. [Technology Stack](#3-technology-stack)
4. [Data Sources and Sensors](#4-data-sources-and-sensors)
5. [Application Flow](#5-application-flow)
6. [Map Interface](#6-map-interface)
7. [Satellite Image Retrieval](#7-satellite-image-retrieval)
8. [Evalscripts (On-the-Fly Image Processing)](#8-evalscripts-on-the-fly-image-processing)
9. [Statistical Time Series Pipeline](#9-statistical-time-series-pipeline)
10. [Single-Pass AI Analysis](#10-single-pass-ai-analysis)
11. [Agentic Analysis Pipeline](#11-agentic-analysis-pipeline)
12. [Curator Agent](#12-curator-agent)
13. [Judge Agent](#13-judge-agent)
14. [Cost Calculation and Reporting](#14-cost-calculation-and-reporting)
15. [Image Cropping to Field Boundary](#15-image-cropping-to-field-boundary)
16. [Agronomic Constraints and Anti-Hallucination Rules](#16-agronomic-constraints-and-anti-hallucination-rules)
17. [Complete Prompts](#17-complete-prompts)
18. [Field Correction Module](#18-field-correction-module)
19. [SAM 2 Local Server](#19-sam-2-local-server)
20. [SAM 2 Debug Tool](#20-sam-2-debug-tool)
21. [3-Layer Land Use Classification](#21-3-layer-land-use-classification)
22. [API Routes Reference](#22-api-routes-reference)
23. [Frontend Components](#23-frontend-components)
24. [File Structure](#24-file-structure)
25. [Environment Variables](#25-environment-variables)
26. [Error Handling and Resilience](#26-error-handling-and-resilience)
27. [Known Limitations](#27-known-limitations)
28. [Future Improvements](#28-future-improvements)

---

## 1. Project Overview

This project is a **Proof of Concept (POC)** for agricultural field analysis using multi-sensor satellite imagery and AI-powered agronomic interpretation. The system allows users to:

1. **Draw agricultural fields** on an interactive map with Brazilian geographic boundaries
2. **Search and retrieve** satellite imagery from 4 different sensors (Sentinel-2, Sentinel-1, Sentinel-3, Landsat 8-9)
3. **Visualize** true color, NDVI (vegetation index), and radar imagery for the selected field
4. **Crop images** to the exact field boundary using client-side canvas operations
5. **Analyze** the field using AI (Google Gemini 3 Flash) with two distinct approaches:
   - **Single-pass analysis**: User-selected images + time series data sent directly to Gemini
   - **Agentic analysis**: A two-agent pipeline (Curator + Judge) that automatically fetches ALL available images, curates them for quality, and performs the final agronomic analysis

The system integrates **numerical time series data** (NDVI and radar backscatter statistics in 5-day intervals from October 1st to the current date) alongside visual imagery, ensuring the AI has both quantitative and qualitative evidence for crop detection, growth stage identification, and planting/harvest date estimation.

### Key Innovation

The agentic pipeline separates data quality assessment from agronomic analysis, leveraging a **Curator Agent** (specialized in remote sensing data quality) to filter and curate the best data before passing it to a **Judge Agent** (specialized in agronomy). This mirrors real-world workflows where data scientists prepare clean datasets before domain experts analyze them.

---

## 2. Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│                        FRONTEND (React/Next.js)                          │
│                                                                          │
│  ┌──────────┐  ┌──────────┐  ┌───────────────┐  ┌─────────────┐        │
│  │ MapView  │→ │ Tools    │→ │ ImageSelector │→ │ ImageViewer │        │
│  │ (Leaflet)│  │ Toolbar  │  │               │  │             │        │
│  └──────────┘  └──┬──┬──┬─┘  └───────────────┘  └─────────────┘        │
│                   │  │  │                                                │
│           ┌───────┘  │  └────────────────┐                              │
│           │          │                   │                               │
│  ┌────────▼──────┐ ┌▼──────────────┐ ┌──▼──────────┐  ┌─────────────┐ │
│  │ SamDebugTool  │ │ FieldCorrect. │ │ Analysis    │  │  Agentic    │ │
│  │ (Canvas)      │ │ Panel (SSE)   │ │ Panel       │  │  Panel(SSE) │ │
│  └───────┬───────┘ └──────┬────────┘ └──────┬──────┘  └──────┬──────┘ │
└──────────┼────────────────┼─────────────────┼────────────────┼─────────┘
           │                │                 │                │
    ┌──────▼────────────────▼─────────────────▼────────────────▼─────────┐
    │                    BACKEND (Next.js API Routes)                     │
    │                                                                     │
    │  ┌──────────────────────┐  ┌───────────────────┐                   │
    │  │ /api/catalog/search  │  │ /api/process/image │                  │
    │  │ /api/stats           │  │ /api/analyze        │                  │
    │  └──────────┬───────────┘  └─────────┬──────────┘                  │
    │             │                         │                             │
    │  ┌──────────▼─────────────────────────▼───────────┐                │
    │  │            lib/cdse.ts (CDSE API Client)        │                │
    │  │  - OAuth2 token management                      │                │
    │  │  - Catalog, Process, Statistical, MultiTemporal │                │
    │  └─────────────────────────┬───────────────────────┘                │
    │                            │                                        │
    │  ┌─────────────────────────┼──────────────────────────────────┐    │
    │  │ /api/agentic-analyze    │  /api/field-correction           │    │
    │  │ (Curator + Judge SSE)   │  (Variance → SAM → QA SSE)      │    │
    │  └─────────────────────────┼──────────────────────────────────┘    │
    │                            │                                        │
    │  ┌─────────────────────────┼──────────────────────────────────┐    │
    │  │ /api/sam-debug     (point-prompt proxy)                    │    │
    │  │ /api/sam-debug/auto (auto-segment + heuristic + Gemini)    │    │
    │  └─────────────────────────┬──────────────────────────────────┘    │
    └────────────────────────────┼───────────────────────────────────────┘
                                 │
         ┌───────────────────────┼───────────────────────────┐
         │                       │                           │
  ┌──────▼──────────┐  ┌────────▼────────┐  ┌──────────────▼──────┐
  │ CDSE Sentinel   │  │ Google Gemini   │  │ SAM 2 Local Server  │
  │ Hub APIs        │  │ AI API          │  │ (FastAPI, CPU)      │
  │                 │  │                 │  │                     │
  │ • Catalog       │  │ • Flash 3       │  │ • /segment          │
  │ • Process       │  │ • Flash-Lite    │  │ • /segment-all      │
  │ • Statistical   │  │ • Vision QA     │  │ • /health           │
  │ • MultiTemporal │  │                 │  │                     │
  └─────────────────┘  └─────────────────┘  └─────────────────────┘
         │
  ┌──────▼──────────┐
  │ Other Services   │
  │ • IBGE WMS       │
  │ • Nominatim OSM  │
  │ • Esri Imagery   │
  └──────────────────┘
```

---

## 3. Technology Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| **Framework** | Next.js 14 (App Router) | Full-stack React framework with API routes |
| **Language** | TypeScript 5 | Type-safe development |
| **UI** | React 18 + Tailwind CSS 3.4 | Responsive, dark-themed interface |
| **Map** | Leaflet 1.9.4 + React-Leaflet 4.2 + Leaflet-Draw 1.0.4 | Interactive map with polygon drawing |
| **Geocoding** | Nominatim (OpenStreetMap) | Location search |
| **Geospatial** | @turf/turf 7.0, d3-contour | Area calculation, polygon operations, raster-to-vector |
| **Image Decoding** | pngjs | Server-side PNG binary mask decoding |
| **Satellite Data** | Copernicus Data Space Ecosystem (CDSE) Sentinel Hub | Multi-sensor satellite imagery and statistics |
| **AI** | Google Gemini 3 Flash / 2.5 Flash-Lite (@google/generative-ai) | Multimodal analysis, curation, and validation |
| **Segmentation** | Meta SAM 2.1 hiera_tiny (Python, FastAPI, PyTorch CPU) | Field polygon refinement and land-use segmentation |
| **Boundaries** | IBGE WMS (geoservicos.ibge.gov.br) | Brazilian state and municipality boundaries |
| **Basemap Tiles** | Esri World Imagery | High-resolution satellite tiles for SAM debug tool |
| **Streaming** | Server-Sent Events (SSE) | Real-time progress from agentic and correction pipelines |

### Node.js Dependencies (package.json)

```json
{
  "dependencies": {
    "@google/generative-ai": "^0.21.0",
    "@turf/turf": "^7.0.0",
    "d3-contour": "^4.0.0",
    "leaflet": "^1.9.4",
    "leaflet-draw": "^1.0.4",
    "next": "^14.2.0",
    "pngjs": "^7.0.0",
    "react": "^18.3.0",
    "react-dom": "^18.3.0",
    "react-leaflet": "^4.2.1"
  }
}
```

### Python Dependencies (sam2-server/requirements.txt)

```
torch>=2.5.1 (CPU-only)
torchvision>=0.20.1
sam-2 @ git+https://github.com/facebookresearch/sam2.git
fastapi>=0.104.0
uvicorn[standard]>=0.24.0
pillow>=10.0.0
numpy>=1.24.0
```
```

---

## 4. Data Sources and Sensors

### 4.1 Sentinel-2 L2A (Optical)
- **Resolution:** 10m (Bands B02, B03, B04, B08)
- **Revisit:** ~5 days
- **Products:** True Color (RGB), NDVI
- **Cloud masking:** Scene Classification Layer (SCL) — masks clouds (8,9,10), cloud shadows (3), and snow (11) as semi-transparent (alpha=0.15)
- **Statistical API:** Supported with SCL-based pixel exclusion
- **Confidence:** 95% (gold standard for vegetation monitoring)

### 4.2 Sentinel-1 GRD (Radar/SAR)
- **Resolution:** ~10m
- **Polarizations:** VV, VH
- **Revisit:** ~6 days
- **Key advantage:** 100% cloud-independent
- **Products:** VV/VH RGB composite, backscatter statistics
- **Statistical API:** Supported (no cloud masking needed)
- **Use case:** Soil moisture, crop structure, growth stage validation

### 4.3 Sentinel-3 OLCI (Optical, Coarse)
- **Resolution:** 300m
- **Bands:** B04 (Blue), B06 (Green), B08 (Red), B17 (NIR)
- **Products:** True Color, NDVI
- **Statistical API:** NOT supported by CDSE (only Process API for images)
- **Limitation:** Too coarse for fields < 200 hectares (very few pixels per field)

### 4.4 Landsat 8-9 L1 (Optical)
- **Resolution:** 30m
- **Bands:** B02 (Blue), B03 (Green), B04 (Red), B05 (NIR), BQA (Quality)
- **Revisit:** ~16 days (combined 8+9)
- **Cloud masking:** BQA band (bits 4: cloud, bit 5: cloud shadow)
- **Statistical API:** Supported with BQA-based cloud exclusion
- **Confidence:** 85% (NOT atmospherically corrected — TOA reflectance, NDVI values may be 0.05-0.15 higher than S2 L2A)
- **Note:** Uses resolution 0.0003 degrees (~30m) for statistical API

### 4.5 Data Confidence Hierarchy

When sensors provide conflicting data, the system prioritizes:

```
S2 (95% confidence) > Landsat (85%) > S3 (varies by field size)
Radar: always complementary (cloud-independent validation)
```

---

## 5. Application Flow

The application follows a 4-phase UI flow:

### Phase 1: Draw (Map Interaction)
1. User searches for a location using Nominatim geocoding
2. User draws a polygon on the map using Leaflet-Draw
3. The polygon coordinates and bounding box are captured
4. User clicks "Finish Drawing"

### Phase 2: Tools (Full-Width Map + Overlay Toolbar)
After drawing, the map goes full-width with an overlay toolbar offering:
- **Comparar Imagens** → transitions to Phase 3 (Select) for satellite image comparison
- **Corrigir Talhao** → opens FieldCorrectionPanel (3-phase pipeline)
- **SAM 2 Debug** → opens SamDebugTool (interactive segmentation)
- **Redesenhar Talhao** → returns to Phase 1 to draw a new polygon

### Phase 3: Select (Image Discovery)
1. System searches CDSE Catalog for all 4 sensor collections in parallel
2. Results are grouped by date, showing available sensors per date
3. User can:
   - **Select up to 6 dates** for manual viewing → Phase 4
   - **Click "Agentic Analyze"** to trigger the agentic pipeline (uses ALL dates)

### Phase 4: View (Image Exploration)
1. System fetches images from CDSE Process API for all selected dates × 5 image types
2. Images are displayed in a grid: rows = dates, columns = image types
3. Optional "Crop to field" toggle uses canvas clipping to show only the field area
4. User can:
   - **Click "Analyze with AI"** for single-pass analysis
   - **Click "Agentic Analyze"** for the agentic pipeline

### Analysis Flows

**Single-Pass Analysis:**
- User-selected images converted to base64
- Backend fetches time series statistics from CDSE
- Everything sent to Gemini 3 Flash in one request
- Response parsed and displayed in a modal

**Agentic Analysis (2-Agent Pipeline):**
- Backend automatically fetches ALL available images from Oct 1st to today
- Backend fetches NDVI + Radar time series statistics
- Curator Agent evaluates every image for quality (batched, 20 per batch)
- Curated images + context passed to Judge Agent for agronomic analysis
- Real-time progress via SSE (Server-Sent Events)
- Cost report calculated and displayed

### Field Correction Flow
- 3-phase SSE pipeline: NDVI Variance → SAM 2 → Gemini QA
- Effective sub-polygon generated and displayed on map
- Configurable CV threshold and force-full-pipeline option

### SAM 2 Debug Flow
- Interactive tool with Manual (point prompts) and Automatic (segment-all + classify) modes
- Polygon-masked satellite image sent to local SAM 2 server
- 3-layer classification: Heuristic → Gemini → User

---

## 6. Map Interface

### Component: `components/MapView.tsx`

**Base Layers:**
- OpenStreetMap (default)
- Esri World Imagery (satellite)

**Overlay Layers (IBGE WMS):**
- **Estados (UF):** Brazilian state boundaries (visible by default)
  - Layer: `CCAR:BC250_Unidade_Federacao_A`
  - Source: `https://geoservicos.ibge.gov.br/geoserver/wms`
- **Municípios:** Brazilian municipality boundaries (off by default, too dense at low zoom)
  - Layer: `CCAR:BC250_Municipio_A`

**Drawing Tools:**
- Polygon drawing with Leaflet-Draw
- Green stroke (#22c55e), 15% fill opacity
- Edit and delete support
- Area calculation using `@turf/turf`

**Search:**
- Nominatim (OpenStreetMap) geocoding
- Fly-to animation on search result
- Bounding box fit when available

---

## 7. Satellite Image Retrieval

### 7.1 Catalog Search

**Route:** `POST /api/catalog/search`

The system queries all 4 CDSE collections in parallel:

```typescript
const [s2Response, s1Response, s3Response, landsatResponse] = await Promise.all([
  searchCatalog({ collections: ["sentinel-2-l2a"], ... filter: `eo:cloud_cover < ${maxCloudCover}` }),
  searchCatalog({ collections: ["sentinel-1-grd"], ... }),  // no cloud filter for radar
  searchCatalog({ collections: ["sentinel-3-olci"], ... }),
  searchCatalog({ collections: ["landsat-ot-l1"], ... }),
]);
```

- **Date range:** Last 120 days from today
- **Cloud cover threshold:** 50% for S2 (configurable)
- **Results:** Up to 100 features per collection
- **Grouping:** Results grouped by date, each date showing available sensors

### 7.2 Image Processing

**Route:** `POST /api/process/image`

Uses the CDSE Process API with custom evalscripts to generate rendered images:

| Image Type | Collection | Evalscript | Output |
|------------|-----------|------------|--------|
| `truecolor` | sentinel-2-l2a | True Color (B04, B03, B02 + SCL mask) | RGB + alpha |
| `ndvi` | sentinel-2-l2a | NDVI color ramp (B08, B04 + SCL mask) | Color-coded NDVI |
| `radar` | sentinel-1-grd | VV/VH RGB composite | False-color composite |
| `s3-ndvi` | sentinel-3-olci | NDVI (B08, B17) | Color-coded NDVI |
| `landsat-ndvi` | landsat-ot-l1 | NDVI (B05, B04 + BQA mask) | Color-coded NDVI |
| `s3-truecolor` | sentinel-3-olci | True Color (B08, B06, B04) | RGB |
| `landsat-truecolor` | landsat-ot-l1 | True Color (B04, B03, B02 + BQA mask) | RGB + alpha |

- **Output resolution:** 512×512 pixels
- **Format:** PNG with transparency (alpha channel for cloud masking)
- **CRS:** EPSG:4326

---

## 8. Evalscripts (On-the-Fly Image Processing)

Evalscripts are JavaScript programs executed on-the-fly by the Sentinel Hub Process API to transform raw satellite bands into rendered outputs. All evalscripts are defined in `lib/evalscripts.ts`.

### 8.1 True Color (S2) with SCL Cloud Masking

```javascript
//VERSION=3
function setup() {
  return {
    input: ["B02", "B03", "B04", "SCL", "dataMask"],
    output: { bands: 4 }
  };
}

function evaluatePixel(sample) {
  var scl = sample.SCL;
  var isCloud = (scl === 3 || scl === 8 || scl === 9 || scl === 10 || scl === 11);
  var alpha = sample.dataMask * (isCloud ? 0.15 : 1.0);
  return [2.5 * sample.B04, 2.5 * sample.B03, 2.5 * sample.B02, alpha];
}
```

**SCL Values Masked:** 3 (cloud shadow), 8 (cloud medium probability), 9 (cloud high probability), 10 (thin cirrus), 11 (snow/ice). Masked pixels rendered at 15% opacity for context without occluding the field.

### 8.2 NDVI Color Ramp (S2) with SCL Masking

```javascript
//VERSION=3
function evaluatePixel(sample) {
  var scl = sample.SCL;
  var isCloud = (scl === 3 || scl === 8 || scl === 9 || scl === 10 || scl === 11);
  var alpha = sample.dataMask * (isCloud ? 0.15 : 1.0);
  var ndvi = (sample.B08 - sample.B04) / (sample.B08 + sample.B04);
  // Color ramp: dark blue (water) → red (bare) → orange → yellow → green (dense vegetation)
  // -0.2: Water (dark blue)
  //  0.0: Bare soil (red)
  //  0.1-0.3: Sparse vegetation (orange-yellow)
  //  0.4-0.6: Moderate vegetation (yellow-green to green)
  //  0.7+: Dense vegetation (dark green)
  return [r, g, b, alpha];
}
```

### 8.3 Radar VV/VH Composite (S1)

```javascript
//VERSION=3
function evaluatePixel(sample) {
  let vv = Math.sqrt(sample.VV);
  let vh = Math.sqrt(sample.VH);
  let ratio = sample.VH > 0 ? Math.sqrt(sample.VV / sample.VH) : 0;
  return [
    Math.min(1, vv * 3.0),   // Red: VV backscatter
    Math.min(1, vh * 5.0),   // Green: VH backscatter
    Math.min(1, ratio * 0.5) // Blue: VV/VH ratio
  ];
}
```

### 8.4 Statistical Evalscripts

Used with the Statistical API to return numeric values (not images):

**NDVI Statistics (S2):**
```javascript
function evaluatePixel(sample) {
  // Exclude: cloud shadows (3), water (6), clouds (8,9,10), snow (11)
  var validMask = 1;
  var scl = sample.SCL;
  if (scl === 3 || scl === 6 || scl === 8 || scl === 9 || scl === 10 || scl === 11) {
    validMask = 0;
  }
  if (sample.B08 + sample.B04 === 0) validMask = 0;
  var ndvi = (sample.B08 - sample.B04) / (sample.B08 + sample.B04);
  return { ndvi: [ndvi], dataMask: [sample.dataMask * validMask] };
}
```

**Radar Statistics (S1):**
```javascript
function evaluatePixel(sample) {
  return {
    vv: [sample.VV],
    vh: [sample.VH],
    dataMask: [sample.dataMask]
  };
}
```

**Landsat NDVI Statistics:**
```javascript
function evaluatePixel(sample) {
  var bqa = sample.BQA;
  var isCloud = ((bqa >> 4) & 1) === 1 || ((bqa >> 5) & 1) === 1;
  var validMask = isCloud ? 0 : 1;
  if (sample.B05 + sample.B04 === 0) validMask = 0;
  var ndvi = (sample.B05 - sample.B04) / (sample.B05 + sample.B04);
  return { ndvi: [ndvi], dataMask: [sample.dataMask * validMask] };
}
```

---

## 9. Statistical Time Series Pipeline

### 9.1 Overview

The system fetches aggregated statistics from the CDSE Statistical API for three data sources, creating a multi-sensor NDVI timeline from October 1st to the current date.

### 9.2 Fetch Strategy (Rate Limit Mitigation)

To avoid CDSE rate limiting when making multiple parallel requests:

1. **S2 NDVI + S1 Radar** are fetched in parallel (2 requests)
2. **Landsat NDVI** is fetched separately, sequentially after the first two complete

```typescript
// Parallel: S2 + S1
const [ndviResponse, radarResponse] = await Promise.all([
  getStatistics({ dataCollection: "sentinel-2-l2a", ... }),
  getStatistics({ dataCollection: "sentinel-1-grd", ... }),
]);

// Sequential: Landsat (staggered to avoid rate limits)
const landsatNdviResponse = await getStatistics({
  dataCollection: "landsat-ot-l1",
  resolution: 0.0003, // ~30m in degrees
  ...
});
```

### 9.3 Resolution Configuration

| Collection | Resolution (degrees) | Approximate Ground Resolution |
|-----------|---------------------|------------------------------|
| sentinel-2-l2a | 0.001 | ~111m |
| sentinel-1-grd | 0.001 | ~111m |
| landsat-ot-l1 | 0.0003 | ~30m |

**Note:** S3 OLCI is NOT supported by the CDSE Statistical API, only by the Process API for images.

### 9.4 Multi-Sensor NDVI Unification

The system creates a unified chronological NDVI timeline by merging S2 and Landsat data with confidence scores:

```typescript
const multiSensorNdvi: MultiSensorNdviEntry[] = [];

// S2 entries: 95% confidence, 10m resolution
for (const e of ndviTimeSeries.filter(e => e.sampleCount > 0)) {
  multiSensorNdvi.push({ ...e, source: "S2", confidence: 95, resolution: "10m" });
}

// Landsat entries: 85% confidence, 30m resolution
for (const e of landsatNdviTimeSeries.filter(e => e.sampleCount > 0)) {
  multiSensorNdvi.push({ ...e, source: "Landsat", confidence: 85, resolution: "30m" });
}

// Sort chronologically
multiSensorNdvi.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
```

### 9.5 Shared Module: `lib/fetch-timeseries.ts`

Both the single-pass analysis route and the agentic pipeline share this module to avoid code duplication. It exports:

- `parseNdviStats()` — Parses NDVI statistics from CDSE response
- `parseRadarStats()` — Parses radar VV/VH statistics from CDSE response
- `fetchAllTimeSeries()` — Complete pipeline to fetch and unify all time series

---

## 10. Single-Pass AI Analysis

### Route: `POST /api/analyze`

**File:** `app/api/analyze/route.ts`

### 10.1 Flow

1. Receive user-selected images (base64) + polygon + field area
2. Fetch time series statistics from CDSE (S2 NDVI, S1 Radar, Landsat NDVI)
3. Build unified multi-sensor NDVI table
4. Construct enriched prompt with:
   - Field information (area, location)
   - Mandatory agronomic constraints (Brazilian crop cycles from EMBRAPA)
   - NDVI phenological markers
   - Cross-validation rules
   - Multi-sensor NDVI time series table
   - Radar backscatter time series table
   - Image list with metadata
5. Send multimodal content (text + images) to Gemini 3 Flash
6. Parse JSON response
7. Attach time series data to response for frontend display

### 10.2 Logging

The system provides detailed server-side logging:

```
[ANALYZE] === NEW ANALYSIS REQUEST ===
[ANALYZE] Images received: 30
[ANALYZE] Total image payload size: 12.5 MB
[ANALYZE] Field area: 150.25 ha
[ANALYZE] Prompt text length: 8.2 KB
[ANALYZE] Estimated text tokens: ~2,050
[ANALYZE] Estimated image tokens: ~33,000 (30 images x ~1100 tokens)
[ANALYZE] Gemini call duration: 45230ms
[ANALYZE] Tokens used - Input: 35,420, Output: 2,180
[ANALYZE] Estimated cost: $0.004398
```

### 10.3 Response Format

```json
{
  "summary": "2-3 sentence assessment",
  "cropDetected": true,
  "cropType": "Soybeans",
  "cropStage": "R5.5 - grain filling",
  "plantingDate": "2025-10-15",
  "harvestDate": "projected: 2026-02-20",
  "cycleDurationDays": 128,
  "peakNdvi": { "value": 0.872, "date": "2025-12-25" },
  "ndviTrend": "detailed analysis...",
  "radarAnalysis": "radar interpretation...",
  "temporalEvolution": "month-by-month narrative...",
  "currentStatus": "current field state...",
  "confidence": 82,
  "agronomicValidation": "cycle duration check...",
  "recommendations": ["recommendation 1", "..."],
  "_timeSeries": { "ndvi": [...], "radar": [...], "multiSensorNdvi": [...] }
}
```

---

## 11. Agentic Analysis Pipeline

### Route: `POST /api/agentic-analyze`

**File:** `app/api/agentic-analyze/route.ts`

### 11.1 Design Philosophy

Instead of having a human select which images are "good" and which to discard, the agentic pipeline automates this decision with two specialized AI agents:

- **Agent 1 (Curator):** Remote sensing data quality specialist — evaluates every image for cloud contamination, sensor appropriateness, temporal relevance, and data consistency
- **Agent 2 (Judge):** Senior agronomist — receives ONLY the curated, high-quality data to perform the final analysis

This separation ensures:
- The Judge never sees noisy or low-quality data
- The Curator's assessment context is forwarded to the Judge
- No relevant data is lost (all high-quality images are passed through)
- Only noise is discarded

### 11.2 SSE (Server-Sent Events) Streaming

The pipeline uses SSE to stream real-time progress updates to the frontend:

```typescript
function sseEncode(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
```

**Event types:**
| Event | Data | When |
|-------|------|------|
| `progress` | `{ phase, current, total, message }` | During each phase |
| `curation` | `{ selected, total, report }` | After Curator completes |
| `result` | `{ analysis, curationReport, costReport }` | After Judge completes |
| `error` | `{ message }` | On any failure |

### 11.3 Five-Phase Pipeline

```
PHASE 1: FETCH ALL IMAGES FROM CDSE
├── Builds fetch tasks for all dates × available sensors
├── Concurrent fetching (5 at a time, 200ms stagger)
├── Failed images skipped (non-fatal)
└── Progress: "Fetching images: 45/59..."

PHASE 2: FETCH TIME SERIES
├── S2 NDVI + S1 Radar in parallel
├── Landsat NDVI sequential (rate limit avoidance)
├── Build multi-sensor NDVI timeline
└── Progress: "Fetching NDVI + Radar time series..."

PHASE 3: CURATOR AGENT
├── Split images into batches of 20
├── Each batch sent to Curator model with prompt + images
├── Scores aggregated across all batches
├── Images filtered by score (threshold: 40)
└── Progress: "Curator Agent evaluating 59 images..."

PHASE 4: JUDGE AGENT
├── Receives only curated images
├── Receives Curator's context summary
├── Performs full agronomic analysis
└── Progress: "Judge Agent analyzing 45 curated images..."

PHASE 5: COST REPORT
├── Calculate token costs for both agents
├── Log detailed report to console
├── Send to frontend
└── Total: "$0.035274 (Curator: $0.002, Judge: $0.033)"
```

### 11.4 Image Fetch Tasks

The system determines which image types to fetch based on sensor availability per date:

```typescript
function buildFetchTasks(availableDates: ImageDate[]): ImageFetchTask[] {
  for (const dateInfo of availableDates) {
    if (dateInfo.sentinel2?.length > 0) {
      tasks.push({ type: "truecolor" });  // S2 True Color
      tasks.push({ type: "ndvi" });        // S2 NDVI
    }
    if (dateInfo.sentinel1?.length > 0) {
      tasks.push({ type: "radar" });       // S1 Radar
    }
    if (dateInfo.landsat?.length > 0) {
      tasks.push({ type: "landsat-ndvi" }); // Landsat NDVI
    }
    if (dateInfo.sentinel3?.length > 0) {
      tasks.push({ type: "s3-ndvi" });     // S3 NDVI
    }
  }
}
```

### 11.5 Concurrency Control

```typescript
const CONCURRENCY = 5;   // Max parallel CDSE requests
const STAGGER_MS = 200;  // Delay between requests within a batch

for (let i = 0; i < tasks.length; i += CONCURRENCY) {
  const batch = tasks.slice(i, i + CONCURRENCY);
  const batchPromises = batch.map(async (task, batchIdx) => {
    if (batchIdx > 0) {
      await new Promise(resolve => setTimeout(resolve, batchIdx * STAGGER_MS));
    }
    // ... fetch image
  });
  await Promise.all(batchPromises);
}
```

---

## 12. Curator Agent

### Files:
- **Prompt:** `server/agents/curator-prompt.ts`
- **Implementation:** `server/agents/curator.ts`

### 12.1 Role

The Curator Agent is a **senior remote sensing data engineer and georeferencing specialist**. It does NOT perform agronomic analysis. Its responsibilities:

1. Evaluate each satellite image for quality (0-100 score)
2. Decide inclusion (score >= 40) or exclusion (score < 40)
3. Identify anomalous time series data points
4. Provide a context summary for the Judge Agent

### 12.2 Scoring Criteria (0-100)

**Visual Quality (0-40 points):**
- Clear image: 35-40 pts
- Light haze (<20%): 20-35 pts
- Moderate clouds (20-50%): 10-20 pts
- Heavy clouds (>50%): 0-10 pts
- Black/empty tiles: -10 to -20 pts penalty

**Sensor Appropriateness (0-20 points):**
- S2 (10m): 20 pts
- S1 Radar: 18 pts
- Landsat (30m): 15 pts
- S3 OLCI (300m): 0-10 pts depending on field size (0 for <200ha)

**Temporal Relevance (0-20 points):**
- Near planting/harvest (NDVI transition): 18-20 pts
- During rapid growth: 18 pts
- During peak plateau (redundant): 10 pts
- No vegetation change: 8 pts

**Data Consistency (0-20 points):**
- Consistent with time series: 20 pts
- Minor discrepancy: 10-15 pts
- Major anomaly: 0-5 pts

### 12.3 Batching Strategy

The Curator processes images in batches of 20 to ensure the model evaluates every single image (smaller models like Flash-Lite tend to truncate output when given too many images):

```typescript
const BATCH_SIZE = 20;

const batches: AgenticImageEntry[][] = [];
for (let i = 0; i < input.images.length; i += BATCH_SIZE) {
  batches.push(input.images.slice(i, i + BATCH_SIZE));
}

// Process batches sequentially (to avoid rate limits)
for (let i = 0; i < batches.length; i++) {
  const { parsed, tokenUsage } = await runCuratorBatch(batches[i], i, ...);
  // Aggregate scores and token usage
}
```

### 12.4 Robust Key Matching

To handle model output variations (e.g., "NDVI" vs "ndvi"), the system uses case-insensitive key matching:

```typescript
function makeKey(date: string, type: string): string {
  return `${date.trim().toLowerCase()}-${type.trim().toLowerCase()}`;
}
```

### 12.5 Model Selection

The Curator model is configurable by the user:

| Model | Cost (Input/1M) | Cost (Output/1M) | Use Case |
|-------|-----------------|-------------------|----------|
| `gemini-2.5-flash-lite` | $0.10 | $0.40 | Cost-efficient (default) |
| `gemini-3-flash-preview` | $0.50 | $3.00 | Higher quality evaluation |

### 12.6 Time Series Quality Check

The Curator also flags anomalous time series intervals:
- NDVI changes > 0.15 in a single 5-day interval (likely cloud contamination)
- NDVI drops below -0.1 (water/shadow artifact)
- Sample count drops significantly (coverage issue)
- Radar backscatter sudden jumps > 50% (processing artifact)

---

## 13. Judge Agent

### Files:
- **Prompt:** `server/agents/judge-prompt.ts`
- **Implementation:** `server/agents/judge.ts`

### 13.1 Role

The Judge Agent is a **senior agronomist and remote sensing scientist**. It always uses `gemini-3-flash-preview` for maximum quality. It receives:

- Only curated images (pre-filtered by the Curator)
- Multi-sensor NDVI time series
- Radar backscatter time series
- Field area and polygon data
- The Curator's context summary (critical data quality notes)

### 13.2 Analysis Tasks

1. **Crop Detection** — Growth-plateau-decline NDVI signature
2. **Crop Type** — Match against EMBRAPA reference crop cycles
3. **Planting Date** — NDVI emergence threshold method
4. **Harvest Date** — NDVI decline method
5. **Current Growth Stage** — Phenological position based on latest NDVI
6. **NDVI Analysis** — Reference >= 5 specific data points with growth rate calculations
7. **Radar Analysis** — VV/VH correlation with crop stages
8. **Confidence Score** — 0-100% based on data consistency

### 13.3 Curator Context Integration

The Judge prompt includes the Curator's assessment:

```
## CURATOR'S CONTEXT SUMMARY
A data quality specialist has pre-filtered and curated the images and data you
are receiving. Their assessment:
${params.curatorContextSummary}
```

This ensures the Judge is aware of any data quality concerns or limitations flagged by the Curator.

---

## 14. Cost Calculation and Reporting

### File: `lib/pricing.ts`

### 14.1 Model Pricing

Based on [Google Gemini API Pricing](https://ai.google.dev/gemini-api/docs/pricing):

| Model | Input (per 1M tokens) | Output (per 1M tokens) |
|-------|----------------------|------------------------|
| Gemini 3 Flash | $0.50 | $3.00 |
| Gemini 2.5 Flash-Lite | $0.10 | $0.40 |

### 14.2 Cost Formula

```typescript
function calculateCost(model, inputTokens, outputTokens): AgentCostReport {
  const inputCost = (inputTokens / 1_000_000) * pricing.inputPer1M;
  const outputCost = (outputTokens / 1_000_000) * pricing.outputPer1M;
  return { totalCost: inputCost + outputCost, ... };
}
```

### 14.3 Console Output

```
================================================================================
[AGENTIC] === COST REPORT ===
[AGENTIC] --- Curator Agent (Gemini 2.5 Flash-Lite) ---
[AGENTIC]   Input tokens:  125,420
[AGENTIC]   Output tokens: 3,280
[AGENTIC]   Cost: $0.013854 (input: $0.012542, output: $0.001312)

[AGENTIC] --- Judge Agent (Gemini 3 Flash) ---
[AGENTIC]   Input tokens:  98,700
[AGENTIC]   Output tokens: 2,450
[AGENTIC]   Cost: $0.056700 (input: $0.049350, output: $0.007350)

[AGENTIC] --- TOTAL ---
[AGENTIC]   Total input tokens:  224,120
[AGENTIC]   Total output tokens: 5,730
[AGENTIC]   Total cost: $0.070554
[AGENTIC]   Total duration: 185.3s (fetch: 95.2s, timeseries: 12.5s, curator: 35.4s, judge: 42.2s)
================================================================================
```

### 14.4 Frontend Display

The cost report is displayed in a collapsible panel showing:
- Per-agent: model name, input/output tokens, cost breakdown
- Total: combined cost, total tokens, duration breakdown by phase

---

## 15. Image Cropping to Field Boundary

### File: `lib/crop-image.ts`

### 15.1 Geo-to-Pixel Conversion

```typescript
export function geoToPixel(
  lon: number, lat: number,
  bbox: [number, number, number, number],
  width: number, height: number
): [number, number] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const x = ((lon - minLon) / (maxLon - minLon)) * width;
  const y = ((maxLat - lat) / (maxLat - minLat)) * height;
  return [x, y];
}
```

### 15.2 Canvas Clipping

```typescript
export function cropImageToPolygon(imageDataUrl, polygonPixels, width, height): Promise<string> {
  // 1. Create canvas
  // 2. Draw polygon clipping path
  // 3. ctx.clip()
  // 4. Draw image within clip
  // 5. Return clipped image as data URL
}
```

This allows users to see ONLY the pixels within their drawn field boundary, eliminating surrounding areas that may confuse visual analysis.

---

## 16. Agronomic Constraints and Anti-Hallucination Rules

A critical design decision was embedding **strict agronomic constraints** directly into the AI prompts to prevent the model from hallucinating impossible crop cycles.

### 16.1 Problem

Without constraints, Gemini could output:
- "Soybeans planted November 1, harvested January 15" (only 75 days — biologically impossible, minimum is 100 days)
- Growth rates exceeding what's physically possible (NDVI jumping 0.3 in 5 days)

### 16.2 Solution: Literature-Based Rules

All constraints are based on **EMBRAPA** (Brazilian Agricultural Research Corporation) reference values:

**Brazilian Crop Cycle Durations:**

| Crop | Cycle Duration | Planting Window | Harvest Window |
|------|---------------|-----------------|----------------|
| Soybeans | 100-150 days | Sep 15 - Dec 31 | Jan - May |
| Corn 1st crop | 120-150 days | Sep - Nov | Feb - Apr |
| Corn 2nd crop (safrinha) | 110-140 days | Jan 15 - Mar 15 | Jun - Aug |
| Cotton | 160-200 days | Dec - Jan | Jun - Aug |
| Sugarcane | 12-18 months | Perennial | Perennial |
| Wheat (south) | 100-130 days | Apr - Jun | Sep - Nov |

**NDVI Phenological Markers:**

| Growth Stage | NDVI Range | Notes |
|-------------|-----------|-------|
| Bare soil / fallow | 0.10-0.20 | Pre-planting or post-harvest |
| Seedling emergence (VE-V2) | 0.20-0.30 | First leaves |
| Active growth (V3-V8) | 0.30-0.60 | Rising ~0.01-0.015/day |
| Full canopy (R1-R5) | 0.70-0.95 | Plateau |
| Senescence (R6-R8) | 0.70→0.30 | Declining over 20-30 days |
| Post-harvest stubble | 0.15-0.25 | Crop residue |

**Cross-Validation Rule:**
```
IF (harvest_date - planting_date) < minimum_cycle_days THEN
  The estimate is WRONG → Revise or state "not yet determinable"
```

### 16.3 Estimation Methods

**Planting Date:**
1. Find date where NDVI first rises above 0.20-0.25 consistently (emergence)
2. Subtract 7-14 days for germination
3. Cross-validate: NDVI should reach 0.7+ within 60-80 days for soy

**Harvest Date:**
1. Find date where NDVI drops below 0.40 after the peak plateau
2. That is approximately R7-R8 (physiological maturity)
3. Cross-validate: harvest - planting >= minimum cycle days

---

## 17. Complete Prompts

### 17.1 Single-Pass Analysis Prompt

This is the complete prompt sent to Gemini 3 Flash for the single-pass analysis route (`/api/analyze`). It is dynamically constructed with the actual data:

```
You are a senior agronomist and remote sensing scientist. Your analysis MUST be
grounded in established crop science literature and phenological constraints. DO
NOT guess or hallucinate dates -- only derive conclusions that are physically and
biologically possible.

## FIELD INFORMATION
- Area: approximately {fieldArea} hectares
- Location: Brazil (inferred from coordinates)
- Analysis window: October 1, 2025 to present

## MANDATORY AGRONOMIC CONSTRAINTS (DO NOT VIOLATE)

You MUST respect these biological minimums when estimating planting and harvest
dates. Any estimate that violates these is WRONG:

### Brazilian Crop Cycle Durations (EMBRAPA reference values):
- **Soybeans**: Total cycle 100-150 days (early: 100-110d, medium: 110-130d,
  late: 130-150d)
  - Planting window: Sep 15 - Dec 31 (varies by state, soybean moratorium)
  - Emergence to V6: ~25-30 days (NDVI rises from 0.15 to 0.4)
  - V6 to R1 (flowering): ~30-40 days (NDVI rises from 0.4 to 0.75+)
  - R1 to R5 (grain filling): ~30-40 days (NDVI plateau at 0.8-0.9)
  - R5 to R8 (maturity): ~15-25 days (NDVI drops from 0.8 to 0.4)
  - Harvest: when NDVI drops below 0.4 sharply
  - MINIMUM cycle: 100 days from planting to harvest. NEVER less.

- **Corn 1st crop (safra)**: Total cycle 120-150 days
  - Planting: Sep-Nov. Harvest: Feb-Apr.

- **Corn 2nd crop (safrinha)**: Total cycle 110-140 days
  - Planting: Jan 15 - Mar 15 (after soybean harvest)
  - Harvest: Jun-Aug

- **Cotton**: Total cycle 160-200 days
  - Planting: Dec-Jan. Harvest: Jun-Aug.

- **Sugarcane**: Perennial, 12-18 month cycle, persistent high NDVI (>0.6
  year-round)

- **Wheat (southern Brazil)**: Total cycle 100-130 days
  - Planting: Apr-Jun (winter crop). Harvest: Sep-Nov.

### NDVI Phenological Markers (literature-based):
- Bare soil / fallow: NDVI 0.10-0.20
- Seedling emergence (VE-V2): NDVI 0.20-0.30
- Active vegetative growth (V3-V8): NDVI 0.30-0.60 (rising ~0.01-0.015/day)
- Full canopy / reproductive (R1-R5): NDVI 0.70-0.95 (plateau)
- Senescence / maturity (R6-R8): NDVI declining from 0.7 to 0.3 over 20-30 days
- Post-harvest stubble: NDVI 0.15-0.25
- Maximum NDVI growth rate: ~0.015/day (anything faster suggests data artifact
  or irrigation effect)

### HOW TO ESTIMATE PLANTING DATE:
- Find the date where NDVI first rises above 0.20-0.25 consistently (emergence)
- Subtract 7-14 days for germination = estimated planting date
- Cross-validate: from planting date, the NDVI should reach 0.7+ within 60-80
  days for soy

### HOW TO ESTIMATE HARVEST DATE:
- Find the date where NDVI drops below 0.40 after the peak plateau
- That is approximately R7-R8 (physiological maturity to harvest)
- Cross-validate: harvest date - planting date MUST be >= minimum cycle duration

### CROSS-VALIDATION RULE:
If (harvest_date - planting_date) < minimum_cycle_days for the identified crop,
your estimate is WRONG. Revise it. If the data window doesn't cover the full
cycle, say "not yet determinable" rather than guess.

## DATA PROVIDED

### A) MULTI-SENSOR NDVI TIME SERIES (Statistical API, unified timeline)
This table merges NDVI data from 2 optical sensors into a single chronological
timeline. Each row has a "Source" column and a "Conf" (confidence) score:
- **S2** (Sentinel-2 L2A): 10m resolution, SCL cloud-masked, 95% confidence.
  Gold standard.
- **Landsat** (Landsat 8-9 L1): 30m resolution, BQA cloud-masked, 85%
  confidence. NOTE: Landsat L1 is NOT atmospherically corrected (TOA reflectance).
  NDVI values may be 0.05-0.15 higher than S2 L2A for the same vegetation. Adjust
  mentally when comparing.

When sensors disagree, trust S2 > Landsat. If S2 has a gap but Landsat shows a
consistent trend, the trend is likely real.

**Multi-Sensor NDVI (sorted chronologically):**
{multiSensorNdviTable}

**Radar Backscatter Time Series (Sentinel-1 GRD - 100% cloud-independent):**
{radarTable}

### B) SATELLITE IMAGES (visual evidence, may have cloud artifacts)
{image list with metadata}

## ANALYSIS TASKS

1. **Crop Detection**: Analyze the NDVI time series curve. Is there a clear
   growth-plateau-decline signature? Reference specific NDVI values and dates.

2. **Crop Type**: Match the NDVI curve timing and shape against the crop
   references above. Justify with cycle duration math.

3. **Planting Date Estimate**: Use the NDVI emergence threshold method. Show
   your calculation. Cross-validate against cycle duration.

4. **Harvest Date Estimate**: Use the NDVI decline method. If harvest hasn't
   occurred yet within the data window, state that explicitly and project based
   on cycle duration.

5. **Current Growth Stage**: Based on the latest NDVI value and where it falls
   on the phenological curve.

6. **NDVI Analysis**: Reference at least 5 specific data points from the table.
   Calculate growth rates (NDVI change per day between intervals).

7. **Radar Analysis**: Correlate VV/VH backscatter trends with the NDVI-derived
   crop stages.

8. **Confidence**: 0-100% based on data consistency. Reduce confidence if:
   insufficient data points, NDVI curve is ambiguous, radar contradicts optical,
   or cycle timing doesn't match known crop parameters.

## RESPONSE FORMAT (JSON only, no markdown):
{
  "summary": "...",
  "cropDetected": true/false,
  "cropType": "...",
  "cropStage": "...",
  "plantingDate": "YYYY-MM-DD or null",
  "harvestDate": "YYYY-MM-DD or 'projected: YYYY-MM-DD' or 'not yet determinable'",
  "cycleDurationDays": number_or_null,
  "peakNdvi": { "value": 0.0, "date": "YYYY-MM-DD" },
  "ndviTrend": "...",
  "radarAnalysis": "...",
  "temporalEvolution": "...",
  "currentStatus": "...",
  "confidence": 0-100,
  "agronomicValidation": "...",
  "recommendations": ["..."]
}
```

### 17.2 Curator Agent Prompt

This is the complete prompt sent to the Curator model. Full source is in `server/agents/curator-prompt.ts`:

```
You are a senior remote sensing data engineer and georeferencing specialist. Your
task is to evaluate the quality of satellite imagery and time series data for an
agricultural field, selecting only the highest-quality, most relevant data for
crop analysis.

## YOUR ROLE
You are the DATA CURATOR. You do NOT perform agronomic analysis. Your job is to:
1. Evaluate each satellite image for quality
2. Score each image 0-100
3. Decide which images to INCLUDE (score >= 40) or EXCLUDE (score < 40)
4. Identify and flag anomalous time series data points
5. Provide a context summary for the downstream agronomic analyst

## FIELD INFORMATION
- Area: approximately {fieldArea} hectares
- Location: Brazil (inferred from coordinates)
- Analysis window: October 1, 2025 to present

## EVALUATION CRITERIA FOR EACH IMAGE

Score each image from 0 to 100 based on these factors:

### Visual Quality (0-40 points)
- **Cloud/haze contamination**: Visible clouds, haze, or atmospheric artifacts
  - Clear image: 35-40 points
  - Light haze (< 20% covered): 20-35 points
  - Moderate clouds (20-50%): 10-20 points
  - Heavy clouds (> 50%): 0-10 points
- **Black/empty tiles**: Sensor gaps or no-data areas
  - Full coverage: +5 points
  - Partial gaps: -10 to -20 points
  - Mostly empty: 0 points (discard)

### Sensor Appropriateness (0-20 points)
- **S2 (10m)**: Gold standard for NDVI analysis, 20 points
- **S1 Radar**: Cloud-independent, always relevant, 18 points
- **Landsat (30m)**: Good complement to S2, 15 points
- **S3 OLCI (300m)**: Only useful for fields > 500ha
  - Field >= 500ha: 10 points
  - Field 200-500ha: 5 points
  - Field < 200ha: 0 points (EXCLUDE)

### Temporal Relevance (0-20 points)
- Near planting (NDVI rising from bare soil): 20 points
- During rapid growth: 18 points
- Near peak canopy: 16 points
- During senescence/harvest: 18 points
- During stable plateau (redundant): 10 points
- No vegetation change: 8 points

### Data Consistency (0-20 points)
- Consistent with time series: 20 points
- Minor discrepancy: 10-15 points
- Major anomaly (likely bad data): 0-5 points

## TIME SERIES QUALITY CHECK
Review the multi-sensor NDVI time series and radar data. Flag any intervals where:
- NDVI changes > 0.15 in a single 5-day interval
- NDVI drops below -0.1
- Sample count drops significantly
- Radar backscatter shows sudden jumps > 50%

## IMAGES TO EVALUATE ({totalImages} total)
{imageList}

## MULTI-SENSOR NDVI TIME SERIES
{multiSensorNdviTable}

## RADAR BACKSCATTER TIME SERIES
{radarTable}

## CRITICAL INSTRUCTIONS
- You MUST return exactly {totalImages} entries in the "scores" array
- Use the EXACT "date" and "type" values as shown in the image labels
- The "type" field must be LOWERCASE exactly as shown
- Do NOT skip any image. Every image MUST have a score.

## BATCH INFO (when batching is active)
This is batch {N} of {M}. You are evaluating {batchSize} images in this batch.
You MUST provide a score for EVERY SINGLE image listed above.

## RESPONSE FORMAT (JSON only, no markdown):
{
  "scores": [
    { "date": "YYYY-MM-DD", "type": "exact_type_lowercase", "score": 0-100,
      "included": true/false, "reason": "brief explanation" }
  ],
  "timeSeriesFlags": [
    { "date": "YYYY-MM-DD", "source": "S2/Landsat/Radar",
      "issue": "description", "recommendation": "exclude/flag/keep" }
  ],
  "contextSummary": "2-3 sentence summary for the agronomic analyst",
  "timeSeriesCleaningSummary": "Brief summary of cleaning actions"
}
```

### 17.3 Judge Agent Prompt

This is the complete prompt sent to the Judge model (always `gemini-3-flash-preview`). Full source is in `server/agents/judge-prompt.ts`:

```
You are a senior agronomist and remote sensing scientist. Your analysis MUST be
grounded in established crop science literature and phenological constraints. DO
NOT guess or hallucinate dates -- only derive conclusions that are physically and
biologically possible.

## CURATOR'S CONTEXT SUMMARY
A data quality specialist has pre-filtered and curated the images and data you
are receiving. Their assessment:
{curatorContextSummary}

## FIELD INFORMATION
- Area: approximately {fieldArea} hectares
- Location: Brazil (inferred from coordinates)
- Analysis window: October 1, 2025 to present

## MANDATORY AGRONOMIC CONSTRAINTS (DO NOT VIOLATE)

[Same constraints as Single-Pass prompt - EMBRAPA reference values, NDVI
phenological markers, planting/harvest estimation methods, cross-validation rule]

## DATA PROVIDED

### A) MULTI-SENSOR NDVI TIME SERIES (Statistical API, curated)
[Same format with sensor confidence hierarchy explanation]

{multiSensorNdviTable}

**Radar Backscatter Time Series:**
{radarTable}

### B) CURATED SATELLITE IMAGES (pre-filtered for quality)
{imageList}

## ANALYSIS TASKS
1. Crop Detection
2. Crop Type
3. Planting Date Estimate
4. Harvest Date Estimate
5. Current Growth Stage
6. NDVI Analysis (>= 5 specific data points with growth rates)
7. Radar Analysis
8. Confidence

## RESPONSE FORMAT (JSON only, no markdown):
{
  "summary": "...",
  "cropDetected": true/false,
  "cropType": "...",
  "cropStage": "...",
  "plantingDate": "...",
  "harvestDate": "...",
  "cycleDurationDays": number,
  "peakNdvi": { "value": 0.0, "date": "..." },
  "ndviTrend": "...",
  "radarAnalysis": "...",
  "temporalEvolution": "...",
  "currentStatus": "...",
  "confidence": 0-100,
  "agronomicValidation": "...",
  "recommendations": ["..."]
}
```

---

## 18. Field Correction Module

### Overview

The Field Correction module (Auto-Correção de Talhão) generates an **effective sub-polygon** representing the actual cultivated area within a user-drawn field boundary. It removes non-agricultural areas such as native vegetation, water bodies, infrastructure, and bare soil.

Adapted from the methodology described in `autocorrecao.md`, replacing Claude with Google Gemini as the AI orchestrator.

### 18.1 Three-Phase Pipeline

```
PHASE 1: NDVI Temporal Variance (always runs)
├── Fetches 18 months of Sentinel-2 data via CDSE multi-temporal Process API
├── Computes per-pixel Coefficient of Variation (CV) of NDVI
├── Pixels with CV > threshold AND min_ndvi < 0.55 = cropland
├── Morphological cleanup (dilate → erode → close → open)
├── Connected component labeling (BFS flood fill)
├── Raster-to-vector conversion (d3-contour)
├── Intersection with original polygon (@turf/turf)
└── Output: coverage percentage, effective sub-polygon

PHASE 2: SAM 2 Refinement (conditional or forced)
├── Triggers when: variance alone is ambiguous OR user forces full pipeline
├── Fetches higher-res true-color image (2-3x variance, up to 512px)
├── Generates dense grid prompt points from variance mask
├── Sends to local SAM 2 server (CPU inference)
├── Downscales SAM mask → morphological cleanup → vectorize → intersect
└── Output: refined effective polygon

PHASE 3: Gemini Vision QA (conditional or forced)
├── Fetches true-color Sentinel-2 image of the field
├── Sends image + correction stats to Gemini 2.0 Flash
├── Gemini validates: approved/rejected + confidence + reasoning
└── Output: QA result with suggested action (accept/reject/manual_review)
```

### 18.2 NDVI Temporal Variance Evalscript

The core algorithm uses Sentinel Hub's `mosaicking: "ORBIT"` to receive ALL Sentinel-2 scenes for the time range and compute per-pixel temporal statistics:

```javascript
// Per-pixel computation across all cloud-free orbits:
// 1. Calculate NDVI for each scene (SCL cloud masking)
// 2. Compute temporal mean, standard deviation, min, max, CV
// 3. Binary classification:
//    - cropland (255): CV > threshold AND min_ndvi < 0.55
//    - non-cropland (0): everything else
```

**Key parameters:**
- `cvThreshold` (default: 0.15) — Coefficient of variation threshold for cropland detection
- `minAreaHa` (default: 0.5) — Minimum patch area in hectares
- `PERMANENT_VEG_MIN_NDVI` (0.55) — Above this minimum NDVI, vegetation is considered permanent (native)
- `MIN_VALID_SCENES` (5) — Minimum cloud-free scenes required

### 18.3 Morphological Operations

After decoding the binary PNG mask, the system applies:

1. **Dilation** (3x3 kernel) — Fills small gaps within cropland
2. **Erosion** (3x3 kernel) — Removes noise and thin extensions
3. **Closing** (dilate → erode) — Connects nearby cropland fragments
4. **Opening** (erode → dilate) — Removes isolated small patches
5. **Connected component labeling** — BFS flood fill identifies distinct regions
6. **Small component removal** — Patches smaller than `minPixels` are discarded

### 18.4 Raster-to-Vector Conversion

Uses `d3-contour` to convert the binary raster mask into GeoJSON polygons:

```typescript
const geoContours = contours().size([width, height]).thresholds([0.5])(maskAsArray);
// Transform pixel coordinates to geographic coordinates using bbox
// Intersect with original polygon using @turf/turf
// Simplify with turf.simplify (tolerance: 0.0001)
```

### 18.5 Point Prompt Generation for SAM 2

Dense grid sampling generates foreground and background points from the variance mask:

- **Foreground (label=1):** 15-25 points placed on cropland pixels in a grid pattern
- **Background (label=0):** 8-12 points placed on non-cropland pixels near the boundary
- Points are scaled to match the higher-resolution SAM input image

### 18.6 Gemini Vision QA Prompt

```
Voce e um agronomo especialista em sensoriamento remoto analisando imagem Sentinel-2.

CONTEXTO:
- Poligono original: {originalAreaHa} ha
- Talhao efetivo proposto: {effectiveAreaHa} ha ({coveragePct}%)
- Etapas processadas: {stagesUsed}

CRITERIOS:
1. LAVOURA: areas verdes com padrao geometrico regular
2. MATA NATIVA: vegetacao densa e irregular, mais escura
3. INFRAESTRUTURA: estradas, construcoes, pivots centrais
4. CORPOS D'AGUA: reflexao escura/azulada
5. SOLO EXPOSTO: areas marrom/beige

Responda em JSON: { approved, confidence, reasoning, suggested_action }
```

### 18.7 Files

| File | Purpose |
|------|---------|
| `lib/field-correction.ts` | Core algorithms (variance, morphology, vectorization, SAM calls) |
| `app/api/field-correction/route.ts` | SSE streaming orchestrator for 3-phase pipeline |
| `server/agents/correction-qa.ts` | Gemini Vision QA agent |
| `server/agents/correction-qa-prompt.ts` | QA prompt builder |
| `components/FieldCorrectionPanel.tsx` | UI panel with progress, results, SAM debug info |

---

## 19. SAM 2 Local Server

### 19.1 Overview

A FastAPI server running Meta's SAM 2.1 (`hiera_tiny`) model on CPU for real-time segmentation. Supports both point-prompt segmentation and automatic mask generation.

**Why local?** The original `autocorrecao.md` methodology specified Roboflow SAM API, which was inaccessible (403 Forbidden). A local server gives full control over prompts and eliminates API costs.

### 19.2 Model Configuration

| Property | Value |
|----------|-------|
| Model | SAM 2.1 hiera_tiny |
| Checkpoint | `sam2.1_hiera_tiny.pt` (~39MB) |
| Config | `configs/sam2.1/sam2.1_hiera_t.yaml` |
| Device | CPU (no GPU required) |
| Memory | ~2-4GB RAM |
| Framework | PyTorch (CPU-only build) |

### 19.3 Endpoints

#### `GET /health`
Health check — returns model status and capabilities.

```json
{
  "status": "ok",
  "model": "sam2.1_hiera_tiny",
  "device": "cpu",
  "has_auto_generator": true
}
```

#### `POST /segment`
Point-prompt segmentation. Accepts foreground/background points and returns the best mask.

**Request:**
```json
{
  "image": "<base64 PNG>",
  "point_coords": [[x1, y1], [x2, y2]],
  "point_labels": [1, 0],
  "multimask": true
}
```

**Response:**
```json
{
  "mask": [true, false, ...],
  "width": 512,
  "height": 512,
  "score": 0.95,
  "inference_time_ms": 12500
}
```

#### `POST /segment-all`
Automatic mask generation — segments everything in the image.

**Request:**
```json
{
  "image": "<base64 PNG>",
  "points_per_side": 16,
  "min_mask_region_area": 500,
  "max_masks": 20
}
```

**Response:**
```json
{
  "masks": [
    {
      "id": 0,
      "mask": [true, false, ...],
      "bbox": [x, y, w, h],
      "area": 25000,
      "score": 0.92,
      "stability_score": 0.95,
      "mean_rgb": [45.2, 120.8, 35.1]
    }
  ],
  "width": 624,
  "height": 686,
  "inference_time_ms": 341864
}
```

**Key:** The `mean_rgb` field is computed per mask as `image_np[mask].mean(axis=0)` — this powers the heuristic classification layer.

### 19.4 Auto Mask Generator Settings (CPU-Friendly)

```python
SAM2AutomaticMaskGenerator(
    model=model,
    points_per_side=16,        # 256 prompts (vs 1024 default)
    pred_iou_thresh=0.7,
    stability_score_thresh=0.9,
    min_mask_region_area=500,
)
```

### 19.5 Setup

```bash
cd sam2-server
pip install -r requirements.txt
python download_checkpoint.py   # Downloads sam2.1_hiera_tiny.pt
python server.py                # Starts at http://localhost:8000
```

### 19.6 Dependencies

```
torch>=2.5.1 (CPU-only via --extra-index-url)
torchvision>=0.20.1
sam-2 @ git+https://github.com/facebookresearch/sam2.git
fastapi>=0.104.0
uvicorn[standard]>=0.24.0
pillow>=10.0.0
numpy>=1.24.0
```

---

## 20. SAM 2 Debug Tool

### 20.1 Overview

An interactive debugging tool for SAM 2 segmentation, accessible from the tools toolbar after drawing a polygon. Provides both manual (point-prompt) and automatic (segment-all) modes with a rich visual interface.

### 20.2 Image Source

The tool uses **Esri World Imagery** tiles composited client-side on an HTML canvas:

1. Compute tile grid from polygon bounding box + 20% padding
2. Fetch all tiles in parallel at optimal zoom level (targeting ~800px)
3. Composite onto offscreen canvas, then crop to the padded bbox
4. Overlay the original polygon outline (dashed cyan stroke)

### 20.3 Polygon Masking for SAM Input

A critical optimization: the image sent to SAM 2 has everything **outside the polygon masked with black**:

```typescript
// Create masked canvas
maskedCtx.fillStyle = "#000000";
maskedCtx.fillRect(0, 0, cropW, cropH);  // Fill black

// Clip to polygon shape
maskedCtx.beginPath();
for (const [lon, lat] of polygon.coordinates[0]) {
  const [px, py] = geoToPixel(lon, lat, paddedBbox, cropW, cropH);
  // moveTo / lineTo
}
maskedCtx.closePath();
maskedCtx.clip();

// Draw satellite image only within the polygon
maskedCtx.drawImage(basemapCanvas, ...);
```

**Result:** SAM 2 focuses exclusively on the field interior. The user sees the full basemap for context, but the model receives only the polygon area.

### 20.4 Manual Mode

- Click to place **foreground** (green, label=1) or **background** (red, label=0) points
- Points are displayed on the overlay canvas with white border circles
- Click "Segmentar" to send the polygon-masked image + points to `/api/sam-debug`
- Result displayed as a semi-transparent magenta overlay
- Stats: SAM score, coverage %, inference time, resolution

### 20.5 Automatic Mode

- Click "Auto Segmentar" to trigger the full classification pipeline
- Calls `/api/sam-debug/auto` which orchestrates SAM 2 + heuristic + Gemini
- Color-coded mask overlays per land-use class
- Segment list with Gemini agree/disagree badges
- Hover to highlight individual segments on the canvas
- User agree/disagree buttons per segment

### 20.6 Component: `components/SamDebugTool.tsx`

Key state management:
- `mode`: "manual" | "auto"
- `maskedImageB64Ref`: Stores the polygon-clipped base64 image (computed once at tile load)
- `autoSegments`: Array of `ClassifiedSegment` objects from the auto pipeline
- `highlightedSegment`: Currently hovered segment ID

---

## 21. 3-Layer Land Use Classification

### 21.1 Pipeline

```mermaid
sequenceDiagram
    participant UI as SamDebugTool
    participant API as /api/sam-debug/auto
    participant SAM2 as SAM2_Server
    participant Gemini as Gemini_Vision

    UI->>UI: User clicks "Auto Segmentar"
    UI->>API: POST polygon-masked image base64
    API->>SAM2: POST /segment-all
    SAM2-->>API: Array of masks with mean_rgb
    API->>API: Heuristic classification per mask
    API->>Gemini: 1 call to validate all classifications
    Gemini-->>API: agree/disagree per segment
    API-->>UI: Segments with class + Gemini badge
    UI->>UI: Color overlay + badges + user buttons
```

### 21.2 Layer 1: Heuristic Classification

Analyzes the `mean_rgb` (average RGB color) of each masked region:

```typescript
function classifyByColor(meanRgb: [R, G, B]): LandUseClass {
  // brightness = (R + G + B) / 3
  // saturation = ((max - min) / max) * 100

  // construction: brightness > 150 && saturation < 30
  // water: B > R && B > G && brightness < 100
  // wetland: G > R && B > R*0.8 && brightness 30-80
  // native_vegetation: G > R && G > B && brightness < 60
  // field_crop: G > R && G > B && brightness >= 60
  // other: everything else
}
```

**Cost:** Zero — purely computational, runs in milliseconds.

### 21.3 Layer 2: Gemini Vision Validation

A single Gemini 2.0 Flash API call reviews ALL segments at once:

```
You are validating automated land-use classifications of satellite image segments.
For each numbered segment, I provide: the heuristic classification and mean RGB values.
Look at the image and for each segment, respond whether you AGREE or DISAGREE
with the classification, and if you disagree, provide the correct class.

Classes: field_crop, water, wetland, native_vegetation, construction, other

Segments:
1. Classified as: field_crop, RGB(45, 120, 35), area: 47.4%
2. Classified as: native_vegetation, RGB(20, 80, 15), area: 34.3%
...

Return JSON:
{ "validations": [
  { "id": 1, "agree": true, "confidence": 0.95 },
  { "id": 2, "agree": false, "suggested_class": "wetland", "confidence": 0.8, "reason": "..." }
]}
```

**Cost:** One Gemini API call per auto-segmentation run.

### 21.4 Layer 3: User Confirmation

For each segment, the UI displays:
- **Color dot** + class label + area percentage
- **Gemini badge**: green check "Gemini concorda" or red X "Sugere: [class]"
- **User buttons**: "Sim" (agree) / "Nao" (disagree) per segment
- **Gemini reasoning**: Shown when Gemini disagrees with the heuristic

### 21.5 Color Coding

| Class | Color | Hex |
|-------|-------|-----|
| Lavoura (field_crop) | Bright green | `#22c55e` |
| Agua (water) | Blue | `#3b82f6` |
| Pantano/Varzea (wetland) | Teal | `#14b8a6` |
| Vegetacao Nativa (native_vegetation) | Dark green | `#166534` |
| Construcao (construction) | Orange | `#f97316` |
| Outros (other) | Gray | `#6b7280` |

### 21.6 Data Flow

```typescript
interface ClassifiedSegment {
  id: number;
  mask: boolean[];                    // Flattened boolean mask (row-major)
  bbox: [x, y, w, h];
  area: number;                       // Pixel count
  areaPct: number;                    // % of total image
  samScore: number;                   // SAM predicted IoU
  meanRgb: [R, G, B];                // Average color in masked region
  heuristicClass: LandUseClass;       // Layer 1 result
  geminiAgrees: boolean;              // Layer 2 result
  geminiSuggestedClass?: LandUseClass;// If Gemini disagrees
  geminiConfidence: number;           // 0-1
  geminiReason?: string;              // Explanation when disagreeing
  finalClass: LandUseClass;           // Heuristic if Gemini agrees, Gemini's if not
  userAgreed?: boolean | null;        // Layer 3 result (null = not yet voted)
}
```

---

## 22. API Routes Reference

| Route | Method | Purpose | Input | Output |
|-------|--------|---------|-------|--------|
| `/api/catalog/search` | POST | Search satellite catalog | polygon, dateFrom, dateTo, maxCloudCover | Dates with available sensors |
| `/api/process/image` | POST | Generate rendered image | bbox, dateFrom, dateTo, imageType, width, height | PNG image (binary) |
| `/api/stats` | POST | Fetch time series statistics | polygon, dateFrom, dateTo, aggregationInterval | NDVI + Radar time series |
| `/api/analyze` | POST | Single-pass AI analysis | images (base64), fieldArea, polygon, bbox | Analysis JSON + time series |
| `/api/agentic-analyze` | POST | Agentic pipeline (SSE) | polygon, bbox, fieldArea, availableDates, curatorModel | SSE stream (progress, curation, result) |
| `/api/field-correction` | POST | Field correction pipeline (SSE) | polygon, bbox, fieldArea, cvThreshold, forceFullPipeline | SSE stream (progress per phase, final result) |
| `/api/sam-debug` | POST | SAM 2 point-prompt segmentation | image (base64), point_coords, point_labels | mask, score, inference_time_ms |
| `/api/sam-debug/auto` | POST | Auto-segment + classify | image (base64) | ClassifiedSegment[] with heuristic + Gemini validation |

---

## 23. Frontend Components

### 23.1 `app/page.tsx` — Main Application Shell

- Manages application phases: `draw` → `tools` → `select` → `view`
- After polygon drawing, enters **tools phase** with a full-width map and overlay toolbar
- Toolbar offers: "Comparar Imagens", "Corrigir Talhao", "SAM 2 Debug"
- Dynamically imports MapView (no SSR for Leaflet)
- Calculates field area using `@turf/turf`
- Orchestrates navigation between phases
- Opens AnalysisPanel, AgenticAnalysisPanel, FieldCorrectionPanel, and SamDebugTool modals

### 23.2 `components/MapView.tsx` — Interactive Map

- Leaflet map with OpenStreetMap + Esri Satellite base layers
- IBGE WMS overlays (Brazilian states and municipalities)
- Leaflet-Draw polygon tool with green styling
- Nominatim location search with fly-to animation
- "Finish Drawing" button extracts polygon GeoJSON + bbox

### 23.3 `components/ImageSelector.tsx` — Date Selection

- Displays available dates grouped by sensor
- Shows sensor badges (S2, S1, S3, Landsat) with resolution info
- Multi-select up to 6 dates with visual checkmarks
- "Load Images" button for manual viewing
- "Agentic Analyze (All dates)" button

### 23.4 `components/ImageViewer.tsx` — Image Grid

- Grid layout: rows = dates, columns = image types (S2 Color, S2 NDVI, Radar, Landsat NDVI, S3 NDVI)
- Progress bar during image loading
- "Crop to field" toggle for canvas clipping
- "Analyze with AI" button (single-pass)
- "Agentic Analyze (All dates)" button

### 23.5 `components/AnalysisPanel.tsx` — Single-Pass Results

- Modal overlay with loading state
- Confidence bar (color-coded: green/yellow/red)
- Key findings grid (crop detected, growth stage, planting/harvest dates, peak NDVI, cycle duration)
- Agronomic validation section
- NDVI Trend, Radar Analysis, Temporal Evolution sections
- Collapsible Raw Time Series Data tables
- Retry button on error

### 23.6 `components/AgenticAnalysisPanel.tsx` — Agentic Results

- Modal overlay with SSE-driven real-time progress
- Curator model selector (before analysis starts)
- Phase indicators: Fetch → Stats → Curator → Judge (with active/completed states)
- Progress bar for image fetching phase
- Same results display as AnalysisPanel plus:
  - Collapsible **Curation Report** (table with date, type, score, status, reason)
  - Collapsible **Cost Report** (per-agent token counts and costs)

### 23.7 `components/FieldCorrectionPanel.tsx` — Field Correction UI

- Full-screen modal with SSE-driven real-time progress
- Phase indicators: Variance → SAM 2 → Gemini QA (with active/completed/failed states)
- Configuration options: CV threshold, force full pipeline toggle
- Status badges: OK, Needs Review, Original OK
- Statistics display: coverage %, effective area, removed area
- Collapsible SAM 2 details (prompt points, resolution, score, mask coverage, inference time)
- Gemini QA results: approved/rejected, confidence, reasoning
- Displays effective polygon on map via callback

### 23.8 `components/SamDebugTool.tsx` — SAM 2 Interactive Debugger

- Full-screen modal with canvas-based rendering
- Mode toggle: Manual vs Automatic
- Client-side Esri World Imagery tile compositing (offscreen canvas)
- Polygon outline overlay (dashed cyan)
- Polygon-masked image for SAM input (black outside polygon)
- **Manual mode**: Foreground/background point placement, segmentation, stats display
- **Automatic mode**: Auto-segmentation + 3-layer classification with color overlays, Gemini badges, user voting, hover highlighting
- Legend with all 6 land-use classes

---

## 24. File Structure

```
Image Analysis/
├── app/
│   ├── page.tsx                          # Main application shell (phases: draw → tools → select → view)
│   ├── layout.tsx                        # Root layout
│   ├── globals.css                       # Global styles (Tailwind)
│   └── api/
│       ├── catalog/search/route.ts       # CDSE catalog search (all 4 sensors in parallel)
│       ├── process/image/route.ts        # CDSE image processing (evalscripts)
│       ├── stats/route.ts                # CDSE statistical time series
│       ├── analyze/route.ts              # Single-pass AI analysis (Gemini 3 Flash)
│       ├── agentic-analyze/route.ts      # Agentic pipeline: Curator + Judge (SSE)
│       ├── field-correction/route.ts     # Field correction pipeline: Variance → SAM → QA (SSE)
│       └── sam-debug/
│           ├── route.ts                  # SAM 2 point-prompt proxy (POST)
│           └── auto/route.ts             # Auto-segment + classify: SAM 2 + heuristic + Gemini
├── components/
│   ├── MapView.tsx                       # Leaflet map + drawing + IBGE boundaries
│   ├── ImageSelector.tsx                 # Date selection UI
│   ├── ImageViewer.tsx                   # Image grid viewer
│   ├── AnalysisPanel.tsx                 # Single-pass results modal
│   ├── AgenticAnalysisPanel.tsx          # Agentic results modal (SSE)
│   ├── FieldCorrectionPanel.tsx          # Field correction progress + results modal
│   └── SamDebugTool.tsx                  # Interactive SAM 2 debugger (manual + auto modes)
├── lib/
│   ├── types.ts                          # TypeScript type definitions (all interfaces)
│   ├── cdse.ts                           # CDSE API client (token, catalog, process, stats, multiTemporal)
│   ├── evalscripts.ts                    # All Sentinel Hub evalscripts
│   ├── field-correction.ts              # Field correction algorithms (variance, morphology, SAM, vectorization)
│   ├── pricing.ts                        # Gemini model pricing + cost calculation
│   ├── fetch-timeseries.ts              # Shared time series fetch pipeline
│   └── crop-image.ts                     # Canvas-based polygon cropping
├── server/
│   └── agents/
│       ├── curator-prompt.ts             # Curator agent prompt builder
│       ├── curator.ts                    # Curator agent implementation
│       ├── judge-prompt.ts               # Judge agent prompt builder
│       ├── judge.ts                      # Judge agent implementation
│       ├── correction-qa-prompt.ts       # Field correction QA prompt builder
│       └── correction-qa.ts             # Gemini Vision QA agent for field correction
├── sam2-server/                          # Python SAM 2 local inference server
│   ├── server.py                         # FastAPI app: /segment, /segment-all, /health
│   ├── requirements.txt                  # Python dependencies (torch, sam-2, fastapi)
│   ├── download_checkpoint.py            # Downloads sam2.1_hiera_tiny.pt checkpoint
│   └── checkpoints/                      # Model weights directory
│       └── sam2.1_hiera_tiny.pt          # ~39MB SAM 2.1 model checkpoint
├── package.json
├── tsconfig.json
├── next.config.ts
├── tailwind.config.ts
├── postcss.config.mjs
├── DOCUMENTATION.md                      # This file - complete technical documentation
├── INTEGRATION-ANALYSIS.md              # Analysis of integration with Merx Agro MVP
├── autocorrecao.md                       # Original field correction methodology reference
├── implementation.md                     # Copernicus sensor research document
└── .env.local                            # Environment variables (not committed)
```

---

## 25. Environment Variables

Create a `.env.local` file with:

```env
# Copernicus Data Space Ecosystem (CDSE) - Sentinel Hub OAuth2
CDSE_CLIENT_ID=your_client_id
CDSE_CLIENT_SECRET=your_client_secret

# Google Gemini AI
GEMINI_API_KEY=your_gemini_api_key

# SAM 2 Local Server (optional — defaults to http://localhost:8000)
SAM2_SERVER_URL=http://localhost:8000
```

### How to obtain credentials:

**CDSE (Copernicus):**
1. Register at https://dataspace.copernicus.eu/
2. Go to https://shapps.dataspace.copernicus.eu/dashboard/#/account/settings
3. Create OAuth2 client credentials (grant type: `client_credentials`)

**Gemini API:**
1. Visit https://ai.google.dev/
2. Create an API key in Google AI Studio
3. Ensure `gemini-3-flash-preview` and `gemini-2.0-flash` models are available

**SAM 2 Server:**
1. No external credentials needed — runs locally
2. Requires Python 3.10+ and ~4GB RAM
3. Model checkpoint (~39MB) downloaded automatically via `download_checkpoint.py`

---

## 26. Error Handling and Resilience

### 26.1 CDSE API Resilience

- **Token caching:** In-memory cache with 60s buffer before expiry, automatic refresh
- **Catalog search:** S3 and Landsat searches wrapped in `.catch()` — failure doesn't block S2/S1
- **Statistical API:** Landsat fetched separately (staggered) to avoid CDSE rate limits
- **S3 OLCI stats:** Explicitly disabled (CDSE does not support `sentinel-3-olci` for Statistics API)
- **Image fetching:** Failed individual images are skipped without aborting the pipeline

### 26.2 Gemini Response Parsing

```typescript
try {
  const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
  const jsonStr = jsonMatch ? jsonMatch[1].trim() : responseText.trim();
  analysis = JSON.parse(jsonStr);
} catch {
  // Fallback: return raw text as summary
  analysis = { summary: responseText, cropDetected: false, confidence: 0 };
}
```

### 26.3 React StrictMode Guard

To prevent duplicate analysis calls in development (React StrictMode double-renders):

```typescript
const hasRun = useRef(false);
useEffect(() => {
  if (hasRun.current) return;
  hasRun.current = true;
  runAnalysis();
}, [runAnalysis]);
```

### 26.4 Curator Batch Fallback

If the Curator model fails to score some images, they are included by default with score 50:

```typescript
for (const img of input.images) {
  if (!scoredKeys.has(makeKey(img.date, img.type))) {
    allScores.push({
      score: 50,
      included: true,
      reason: "Not evaluated by curator, included by default",
    });
  }
}
```

---

## 27. Known Limitations

1. **S3 OLCI resolution:** At 300m, S3 provides very few useful pixels for fields under 200 hectares. The Curator correctly penalizes these images.

2. **Landsat TOA reflectance:** Landsat L1 data is NOT atmospherically corrected, so NDVI values are systematically 0.05-0.15 higher than S2 L2A. The prompts explicitly warn the AI about this.

3. **CDSE rate limits:** Making >3 concurrent requests to CDSE can trigger rate limiting. The system mitigates this with staggered fetching and sequential Landsat requests.

4. **Gemini output truncation:** Smaller models (Flash-Lite) can truncate output when given many images. Solved with batching (20 images per batch) and explicit "CRITICAL INSTRUCTIONS" in the prompt.

5. **No persistent storage:** All analysis results are transient (in-memory only). No database or file storage.

6. **Single-field analysis:** The system analyzes one field at a time. No multi-field comparison or portfolio analysis.

7. **Brazil-focused:** Crop cycle constraints and geographic boundaries are specific to Brazil.

8. **SAM 2 on CPU:** Inference times are 5-6 minutes for automatic segmentation and 10-15 seconds for point-prompt segmentation. A GPU would reduce this to seconds.

9. **Heuristic classification accuracy:** RGB-based color heuristics are a rough first pass. Dark shadows, atmospheric haze, and soil moisture can confuse the classifier. The Gemini validation layer compensates for this.

10. **Esri World Imagery availability:** Some remote regions may have lower-resolution tiles or missing coverage at high zoom levels.

---

## 28. Future Improvements

1. **Persistent results database** — Store analyses with timestamps for historical comparison
2. **Time series visualization** — Interactive NDVI/Radar charts (Chart.js or Recharts)
3. **Multi-field portfolio** — Compare multiple fields side by side
4. **Automatic field detection** — Use AI to suggest field boundaries from imagery
5. **Alert system** — Monitor fields continuously and alert on anomalies
6. **Report generation** — PDF export of analysis with maps and charts
7. **HLS integration** — Harmonized Landsat Sentinel data for seamless optical time series
8. **MODIS integration** — Daily NDVI for gap-filling during cloudy periods
9. **Soil moisture estimation** — S1 radar inversion models
10. **Yield estimation** — Integrate NDVI integral with crop models for yield prediction
11. **GPU acceleration** — Move SAM 2 inference to GPU for real-time segmentation (~100x speedup)
12. **User classification feedback loop** — Use Layer 3 (user votes) to retrain/improve the heuristic classifier
13. **Multi-temporal classification** — Use NDVI time series signatures per segment for more accurate land-use classification
14. **Integration with Merx Agro MVP** — Embed POC capabilities into the production agronomic monitoring platform (see INTEGRATION-ANALYSIS.md)