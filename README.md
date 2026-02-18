# Sentinel Field Analysis POC

Agricultural field analysis using multi-sensor satellite imagery (Sentinel-1/2, Landsat 8-9, Sentinel-3) from Copernicus Data Space Ecosystem (CDSE) with AI-powered crop detection via Google Gemini, field polygon correction (NDVI variance + SAM 2 + Gemini QA), and automatic land-use segmentation/classification.

## Features

### Satellite Imagery & Analysis
- **Interactive Map** - OpenStreetMap + Esri World Imagery basemap, location search, polygon drawing, IBGE geographic boundaries (Brazilian states & municipalities)
- **Multi-Sensor Imagery** - Sentinel-2 (True Color, NDVI), Sentinel-1 (Radar VV/VH), Landsat 8-9 (NDVI, True Color), Sentinel-3 OLCI (NDVI, True Color)
- **Catalog Search** - Searches all 4 sensor collections in parallel, last 120 days, grouped by date
- **Field Crop** - Images cropped to the exact drawn polygon boundary via canvas clipping
- **Single-Pass AI Analysis** - Gemini 3 Flash multimodal analysis of crop presence, growth stage, NDVI trends, and radar patterns
- **Agentic AI Analysis** - Two-agent pipeline (Curator + Judge) that fetches ALL available images, curates for quality, and performs agronomic analysis with cost reporting

### Field Correction Module
- **NDVI Temporal Variance** - Identifies cropland via coefficient of variation from 18 months of Sentinel-2 data
- **SAM 2 Refinement** - Local SAM 2.1 (hiera_tiny) on CPU refines polygon boundaries using point prompts
- **Gemini Vision QA** - Validates the corrected polygon with multimodal AI
- **SSE Progress Streaming** - Real-time updates for each pipeline phase

### SAM 2 Debug Tool
- **Manual Mode** - Interactive foreground/background point placement, real-time segmentation
- **Automatic Mode** - SAM 2 auto-segmentation with 3-layer land-use classification:
  1. **Heuristic** - RGB color analysis classifies each segment (field crop, water, wetland, native vegetation, construction, other)
  2. **Gemini Validation** - Gemini Vision reviews and agrees/disagrees with each classification
  3. **User Confirmation** - Human-in-the-loop agree/disagree buttons per segment
- **Polygon Masking** - Only the polygon interior is sent to SAM 2 (black mask outside), while the full basemap is displayed for context
- **High-Resolution Imagery** - Esri World Imagery tiles composited client-side

## Setup

### 1. Install Node.js dependencies:
```bash
npm install
```

### 2. Install SAM 2 server (Python):
```bash
cd sam2-server
pip install -r requirements.txt
python download_checkpoint.py
```

**Requirements:** Python 3.10+, ~4GB RAM (CPU-only, no GPU needed)

### 3. Configure environment variables:
```bash
cp .env.local.example .env.local
```
Edit `.env.local` with your credentials:
- `CDSE_CLIENT_ID` / `CDSE_CLIENT_SECRET` - From [CDSE Dashboard](https://shapps.dataspace.copernicus.eu/dashboard/#/account/settings) (OAuth clients section)
- `GEMINI_API_KEY` - From [Google AI Studio](https://aistudio.google.com/apikey)

### 4. Start both servers:

**Terminal 1 — SAM 2 server (backend):**
```bash
cd sam2-server
python server.py
# Runs at http://localhost:8000
```

**Terminal 2 — Next.js (frontend):**
```bash
npm run dev
# Runs at http://localhost:3000
```

### 5. Open [http://localhost:3000](http://localhost:3000)

## Usage Flow

### Image Analysis
1. **Search** for a location using the search bar
2. **Draw** a polygon around the agricultural field
3. Click **"Finish Drawing"** — the toolbar appears with available tools
4. **Comparar Imagens** — Search and view satellite imagery across multiple dates/sensors
5. **Analyze with AI** — Single-pass or Agentic (Curator + Judge) analysis

### Field Correction
1. Draw a polygon and click **"Corrigir Talhao"** from the tools toolbar
2. The 3-phase pipeline runs automatically (Variance → SAM 2 → Gemini QA)
3. The effective sub-polygon is displayed on the map

### SAM 2 Debug Tool
1. Draw a polygon and click **"SAM 2 Debug"** from the tools toolbar
2. **Manual mode**: Click to place foreground/background points, then segment
3. **Automatic mode**: Click "Auto Segmentar" for full classification pipeline

## Tech Stack

- **Frontend**: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS
- **Map**: Leaflet + React-Leaflet + Leaflet-Draw, IBGE WMS boundaries
- **Satellite Data**: Copernicus Data Space Ecosystem (CDSE Sentinel Hub APIs)
- **AI**: Google Gemini 3 Flash / 2.5 Flash-Lite (@google/generative-ai)
- **Segmentation**: Meta SAM 2.1 (hiera_tiny) via local FastAPI server (PyTorch CPU)
- **Geospatial**: @turf/turf, d3-contour (raster-to-vector), pngjs
- **Image Source**: Esri World Imagery (high-res tiles for SAM debug)
- **Streaming**: Server-Sent Events (SSE) for real-time progress
