"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import type { FieldPolygon } from "@/lib/types";

// ============================================================
// Types
// ============================================================

interface SamDebugToolProps {
  polygon: FieldPolygon;
  bbox: [number, number, number, number];
  fieldArea: number;
  onClose: () => void;
}

interface PromptPoint {
  x: number;
  y: number;
  label: 0 | 1;
}

interface SegmentResult {
  mask: boolean[];
  width: number;
  height: number;
  score: number;
  inference_time_ms: number;
}

type LandUseClass = "field_crop" | "water" | "wetland" | "native_vegetation" | "construction" | "other";

interface ClassifiedSegment {
  id: number;
  mask: boolean[];
  bbox: [number, number, number, number];
  area: number;
  areaPct: number;
  samScore: number;
  meanRgb: [number, number, number];
  heuristicClass: LandUseClass;
  geminiAgrees: boolean;
  geminiSuggestedClass?: LandUseClass;
  geminiConfidence: number;
  geminiReason?: string;
  finalClass: LandUseClass;
  userAgreed?: boolean | null;
}

type ToolMode = "manual" | "auto";

const CLASS_COLORS: Record<LandUseClass, string> = {
  field_crop: "#22c55e",
  water: "#3b82f6",
  wetland: "#14b8a6",
  native_vegetation: "#166534",
  construction: "#f97316",
  other: "#6b7280",
};

const CLASS_LABELS: Record<LandUseClass, string> = {
  field_crop: "Lavoura",
  water: "Agua",
  wetland: "Pantano/Varzea",
  native_vegetation: "Vegetacao Nativa",
  construction: "Construcao",
  other: "Outros",
};

// ============================================================
// Tile math helpers
// ============================================================

const TILE_SIZE = 256;
const ESRI_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function lon2tile(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom);
}

function lat2tile(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    Math.pow(2, zoom)
  );
}

interface TileGrid {
  z: number;
  tileXMin: number;
  tileXMax: number;
  tileYMin: number;
  tileYMax: number;
  offsetX: number;
  offsetY: number;
  pxWidth: number;
  pxHeight: number;
  paddedBbox: [number, number, number, number];
}

function computeTileGrid(
  bbox: [number, number, number, number],
  targetPx: number
): TileGrid {
  const [west, south, east, north] = bbox;

  // Pad bbox by 20% on each side for context
  const padLon = (east - west) * 0.2;
  const padLat = (north - south) * 0.2;
  const pWest = west - padLon;
  const pSouth = south - padLat;
  const pEast = east + padLon;
  const pNorth = north + padLat;

  let bestZoom = 16;
  for (let z = 18; z >= 10; z--) {
    const xMin = lon2tile(pWest, z);
    const xMax = lon2tile(pEast, z);
    const yMin = lat2tile(pNorth, z);
    const yMax = lat2tile(pSouth, z);
    const pxW = (xMax - xMin) * TILE_SIZE;
    const pxH = (yMax - yMin) * TILE_SIZE;
    if (Math.max(pxW, pxH) <= targetPx * 1.5) {
      bestZoom = z;
      break;
    }
  }

  const z = bestZoom;
  const xMinF = lon2tile(pWest, z);
  const xMaxF = lon2tile(pEast, z);
  const yMinF = lat2tile(pNorth, z);
  const yMaxF = lat2tile(pSouth, z);

  const tileXMin = Math.floor(xMinF);
  const tileXMax = Math.floor(xMaxF);
  const tileYMin = Math.floor(yMinF);
  const tileYMax = Math.floor(yMaxF);

  const offsetX = (xMinF - tileXMin) * TILE_SIZE;
  const offsetY = (yMinF - tileYMin) * TILE_SIZE;
  const pxWidth = Math.round((xMaxF - xMinF) * TILE_SIZE);
  const pxHeight = Math.round((yMaxF - yMinF) * TILE_SIZE);

  return {
    z, tileXMin, tileXMax, tileYMin, tileYMax, offsetX, offsetY, pxWidth, pxHeight,
    paddedBbox: [pWest, pSouth, pEast, pNorth],
  };
}

function tileUrl(z: number, x: number, y: number): string {
  return ESRI_URL.replace("{z}", String(z)).replace("{y}", String(y)).replace("{x}", String(x));
}

/** Convert a geographic coordinate to pixel position on the cropped canvas */
function geoToPixel(
  lon: number, lat: number,
  paddedBbox: [number, number, number, number],
  imgW: number, imgH: number
): [number, number] {
  const [w, s, e, n] = paddedBbox;
  const x = ((lon - w) / (e - w)) * imgW;
  const y = ((n - lat) / (n - s)) * imgH;
  return [x, y];
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ============================================================
// Component
// ============================================================

export default function SamDebugTool({ polygon, bbox, fieldArea, onClose }: SamDebugToolProps) {
  // Tool mode
  const [mode, setMode] = useState<ToolMode>("auto");

  // Image state
  const [imageReady, setImageReady] = useState(false);
  const [imageWidth, setImageWidth] = useState(0);
  const [imageHeight, setImageHeight] = useState(0);
  const [loadingImage, setLoadingImage] = useState(true);
  const [imageError, setImageError] = useState<string | null>(null);
  const [tileZoom, setTileZoom] = useState(0);
  const [paddedBbox, setPaddedBbox] = useState<[number, number, number, number]>(bbox);

  // Manual mode state
  const [points, setPoints] = useState<PromptPoint[]>([]);
  const [pointMode, setPointMode] = useState<0 | 1>(1);
  const [segmenting, setSegmenting] = useState(false);
  const [manualResult, setManualResult] = useState<SegmentResult | null>(null);
  const [segError, setSegError] = useState<string | null>(null);

  // Auto mode state
  const [autoSegmenting, setAutoSegmenting] = useState(false);
  const [autoSegments, setAutoSegments] = useState<ClassifiedSegment[] | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [highlightedSegment, setHighlightedSegment] = useState<number | null>(null);

  // Canvas refs
  const containerRef = useRef<HTMLDivElement>(null);
  const imageCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const [displayScale, setDisplayScale] = useState(1);

  // Stores the polygon-masked image (black outside polygon) for SAM input
  const maskedImageB64Ref = useRef<string>("");

  // ============================================================
  // Load Esri tiles
  // ============================================================

  useEffect(() => {
    let cancelled = false;

    async function loadTiles() {
      setLoadingImage(true);
      setImageError(null);

      try {
        const grid = computeTileGrid(bbox, 800);
        const { z, tileXMin, tileXMax, tileYMin, tileYMax, offsetX, offsetY, pxWidth, pxHeight } = grid;

        setTileZoom(z);
        setPaddedBbox(grid.paddedBbox);

        const gridW = (tileXMax - tileXMin + 1) * TILE_SIZE;
        const gridH = (tileYMax - tileYMin + 1) * TILE_SIZE;
        const offscreen = document.createElement("canvas");
        offscreen.width = gridW;
        offscreen.height = gridH;
        const offCtx = offscreen.getContext("2d");
        if (!offCtx) throw new Error("Cannot create offscreen canvas");

        const promises: Promise<void>[] = [];
        for (let ty = tileYMin; ty <= tileYMax; ty++) {
          for (let tx = tileXMin; tx <= tileXMax; tx++) {
            const url = tileUrl(z, tx, ty);
            const dx = (tx - tileXMin) * TILE_SIZE;
            const dy = (ty - tileYMin) * TILE_SIZE;
            promises.push(
              new Promise<void>((resolve) => {
                const img = new Image();
                img.crossOrigin = "anonymous";
                img.onload = () => { offCtx.drawImage(img, dx, dy); resolve(); };
                img.onerror = () => { offCtx.fillStyle = "#1e293b"; offCtx.fillRect(dx, dy, TILE_SIZE, TILE_SIZE); resolve(); };
                img.src = url;
              })
            );
          }
        }

        await Promise.all(promises);
        if (cancelled) return;

        const cropW = Math.min(pxWidth, gridW - Math.round(offsetX));
        const cropH = Math.min(pxHeight, gridH - Math.round(offsetY));
        setImageWidth(cropW);
        setImageHeight(cropH);

        const canvas = imageCanvasRef.current;
        const container = containerRef.current;
        if (!canvas || !container) return;

        const maxW = container.clientWidth;
        const maxH = container.clientHeight;
        const scale = Math.min(maxW / cropW, maxH / cropH, 1);
        const displayW = Math.round(cropW * scale);
        const displayH = Math.round(cropH * scale);

        canvas.width = displayW;
        canvas.height = displayH;
        setDisplayScale(scale);

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(offscreen, Math.round(offsetX), Math.round(offsetY), cropW, cropH, 0, 0, displayW, displayH);

        if (overlayCanvasRef.current) {
          overlayCanvasRef.current.width = displayW;
          overlayCanvasRef.current.height = displayH;
        }

        // Create polygon-masked image for SAM input (black outside polygon)
        const maskedCanvas = document.createElement("canvas");
        maskedCanvas.width = cropW;
        maskedCanvas.height = cropH;
        const maskedCtx = maskedCanvas.getContext("2d");
        if (maskedCtx && polygon?.coordinates?.[0]) {
          // Fill entire canvas with black
          maskedCtx.fillStyle = "#000000";
          maskedCtx.fillRect(0, 0, cropW, cropH);

          // Clip to polygon shape and draw satellite image inside
          maskedCtx.save();
          maskedCtx.beginPath();
          const ring = polygon.coordinates[0];
          for (let i = 0; i < ring.length; i++) {
            const [pLon, pLat] = ring[i];
            const [px, py] = geoToPixel(pLon, pLat, grid.paddedBbox, cropW, cropH);
            if (i === 0) maskedCtx.moveTo(px, py);
            else maskedCtx.lineTo(px, py);
          }
          maskedCtx.closePath();
          maskedCtx.clip();
          // Draw full-res cropped basemap within the polygon clip
          maskedCtx.drawImage(
            offscreen,
            Math.round(offsetX), Math.round(offsetY), cropW, cropH,
            0, 0, cropW, cropH
          );
          maskedCtx.restore();

          maskedImageB64Ref.current = maskedCanvas
            .toDataURL("image/png")
            .replace(/^data:image\/png;base64,/, "");
        }

        setImageReady(true);
      } catch (err) {
        if (!cancelled) setImageError(err instanceof Error ? err.message : "Failed to load tiles");
      } finally {
        if (!cancelled) setLoadingImage(false);
      }
    }

    loadTiles();
    return () => { cancelled = true; };
  }, [bbox, polygon]);

  // ============================================================
  // Draw overlay
  // ============================================================

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // --- Auto mode: draw classified segments ---
    if (mode === "auto" && autoSegments) {
      const imgData = ctx.createImageData(canvas.width, canvas.height);

      // SAM masks have same dimensions as the input image
      const maskW = imageWidth;
      const maskH = imageHeight;

      for (const seg of autoSegments) {
        const color = hexToRgb(CLASS_COLORS[seg.finalClass]);
        const isHighlighted = highlightedSegment === seg.id;
        const alpha = isHighlighted ? 160 : 90;

        for (let dy = 0; dy < canvas.height; dy++) {
          for (let dx = 0; dx < canvas.width; dx++) {
            const mx = Math.min(Math.floor(dx / displayScale), maskW - 1);
            const my = Math.min(Math.floor(dy / displayScale), maskH - 1);
            const maskIdx = my * maskW + mx;
            if (maskIdx < seg.mask.length && seg.mask[maskIdx]) {
              const pixIdx = (dy * canvas.width + dx) * 4;
              // Blend with existing (additive for overlapping)
              imgData.data[pixIdx] = Math.min(255, imgData.data[pixIdx] + color[0]);
              imgData.data[pixIdx + 1] = Math.min(255, imgData.data[pixIdx + 1] + color[1]);
              imgData.data[pixIdx + 2] = Math.min(255, imgData.data[pixIdx + 2] + color[2]);
              imgData.data[pixIdx + 3] = Math.min(255, imgData.data[pixIdx + 3] + alpha);
            }
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    // --- Manual mode: draw single mask ---
    if (mode === "manual" && manualResult && manualResult.mask.length > 0) {
      const imgData = ctx.createImageData(canvas.width, canvas.height);
      const maskW = manualResult.width;
      const maskH = manualResult.height;

      for (let dy = 0; dy < canvas.height; dy++) {
        for (let dx = 0; dx < canvas.width; dx++) {
          const mx = Math.min(Math.floor(dx / displayScale), maskW - 1);
          const my = Math.min(Math.floor(dy / displayScale), maskH - 1);
          const maskIdx = my * maskW + mx;
          const pixIdx = (dy * canvas.width + dx) * 4;
          if (manualResult.mask[maskIdx]) {
            imgData.data[pixIdx] = 220;
            imgData.data[pixIdx + 1] = 50;
            imgData.data[pixIdx + 2] = 180;
            imgData.data[pixIdx + 3] = 100;
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    // --- Draw polygon outline ---
    if (polygon && polygon.coordinates && polygon.coordinates[0]) {
      const ring = polygon.coordinates[0];
      ctx.beginPath();
      for (let i = 0; i < ring.length; i++) {
        const [lon, lat] = ring[i];
        const [px, py] = geoToPixel(lon, lat, paddedBbox, imageWidth, imageHeight);
        const dx = px * displayScale;
        const dy = py * displayScale;
        if (i === 0) ctx.moveTo(dx, dy);
        else ctx.lineTo(dx, dy);
      }
      ctx.closePath();
      ctx.strokeStyle = "#06b6d4"; // cyan
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // --- Draw manual points ---
    if (mode === "manual") {
      for (const pt of points) {
        const cx = pt.x * displayScale;
        const cy = pt.y * displayScale;
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.fillStyle = "white";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 6, 0, Math.PI * 2);
        ctx.fillStyle = pt.label === 1 ? "#22c55e" : "#ef4444";
        ctx.fill();
      }
    }
  }, [mode, points, manualResult, autoSegments, highlightedSegment, displayScale, polygon, paddedBbox, imageWidth, imageHeight]);

  // ============================================================
  // Manual mode handlers
  // ============================================================

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (mode !== "manual") return;
      const canvas = overlayCanvasRef.current;
      if (!canvas || segmenting) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(Math.round((e.clientX - rect.left) / displayScale), imageWidth - 1));
      const y = Math.max(0, Math.min(Math.round((e.clientY - rect.top) / displayScale), imageHeight - 1));
      setPoints((prev) => [...prev, { x, y, label: pointMode }]);
    },
    [mode, displayScale, imageWidth, imageHeight, pointMode, segmenting]
  );

  const handleSegment = useCallback(async () => {
    if (points.length === 0 || !maskedImageB64Ref.current) return;
    setSegmenting(true);
    setSegError(null);
    try {
      const base64 = maskedImageB64Ref.current;

      const res = await fetch("/api/sam-debug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64, point_coords: points.map((p) => [p.x, p.y]), point_labels: points.map((p) => p.label) }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({ error: "Failed" })); throw new Error(err.error || `HTTP ${res.status}`); }
      setManualResult(await res.json());
    } catch (err) {
      setSegError(err instanceof Error ? err.message : "Segmentation failed");
    } finally {
      setSegmenting(false);
    }
  }, [points]);

  // ============================================================
  // Auto mode handler
  // ============================================================

  const handleAutoSegment = useCallback(async () => {
    if (!maskedImageB64Ref.current) return;
    setAutoSegmenting(true);
    setAutoError(null);
    setAutoSegments(null);
    try {
      const base64 = maskedImageB64Ref.current;

      const res = await fetch("/api/sam-debug/auto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64, width: imageWidth, height: imageHeight }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({ error: "Failed" })); throw new Error(err.error || `HTTP ${res.status}`); }
      const data = await res.json();
      setAutoSegments(data.segments as ClassifiedSegment[]);
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : "Auto segmentation failed");
    } finally {
      setAutoSegmenting(false);
    }
  }, [imageWidth, imageHeight]);

  // User agree/disagree
  const handleUserVote = useCallback((segId: number, agrees: boolean) => {
    setAutoSegments((prev) =>
      prev ? prev.map((s) => (s.id === segId ? { ...s, userAgreed: agrees } : s)) : prev
    );
  }, []);

  // ============================================================
  // Stats
  // ============================================================

  const fgCount = points.filter((p) => p.label === 1).length;
  const bgCount = points.filter((p) => p.label === 0).length;
  const maskCoverage = manualResult
    ? ((manualResult.mask.filter(Boolean).length / manualResult.mask.length) * 100).toFixed(1)
    : null;

  const isProcessing = segmenting || autoSegmenting;

  // ============================================================
  // Render
  // ============================================================

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex">
      {/* Main canvas area */}
      <div className="flex-1 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 bg-slate-900 border-b border-slate-700">
          <div className="flex items-center gap-4">
            <div>
              <h2 className="text-lg font-bold text-white">
                <span className="bg-gradient-to-r from-purple-400 to-pink-500 bg-clip-text text-transparent">
                  SAM 2 Debug
                </span>
              </h2>
            </div>
            {/* Mode toggle */}
            <div className="flex bg-slate-800 rounded-lg p-0.5">
              <button
                onClick={() => setMode("auto")}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                  mode === "auto" ? "bg-purple-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                Automatico
              </button>
              <button
                onClick={() => setMode("manual")}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                  mode === "manual" ? "bg-purple-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                Manual
              </button>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-700 transition">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>

        {/* Canvas */}
        <div ref={containerRef} className="flex-1 relative overflow-hidden bg-slate-950 flex items-center justify-center">
          <div
            className="relative"
            style={{
              cursor: isProcessing ? "wait" : mode === "manual" && imageReady ? "crosshair" : "default",
              visibility: imageReady ? "visible" : "hidden",
              position: imageReady ? "relative" : "absolute",
            }}
          >
            <canvas ref={imageCanvasRef} className="block" />
            <canvas ref={overlayCanvasRef} className="absolute top-0 left-0 block" onClick={handleCanvasClick} />
          </div>

          {loadingImage && (
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-purple-500" />
              <p className="text-sm text-slate-400 mt-3">Carregando tiles Esri (zoom {tileZoom})...</p>
            </div>
          )}
          {imageError && (
            <div className="absolute inset-0 flex items-center justify-center">
              <p className="text-red-400 text-sm">{imageError}</p>
            </div>
          )}
          {isProcessing && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
              <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-purple-500" />
                <p className="text-sm text-white font-medium">
                  {autoSegmenting ? "Auto-segmentando + classificando..." : "SAM 2 processando (CPU)..."}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right panel */}
      <div className="w-96 bg-slate-900 border-l border-slate-700 flex flex-col overflow-hidden">
        {/* ===== AUTO MODE PANEL ===== */}
        {mode === "auto" && (
          <>
            <div className="p-4 border-b border-slate-700">
              <button
                onClick={handleAutoSegment}
                disabled={autoSegmenting || !imageReady}
                className="w-full px-4 py-3 bg-purple-600 text-white rounded-xl font-semibold hover:bg-purple-700 transition text-sm disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {autoSegmenting ? (
                  <><div className="animate-spin rounded-full h-4 w-4 border-t-2 border-white" /> Processando...</>
                ) : (
                  <><svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" /></svg> Auto Segmentar</>
                )}
              </button>
              {autoError && <p className="text-red-400 text-xs mt-2">{autoError}</p>}
            </div>

            {/* Legend */}
            <div className="p-3 border-b border-slate-700">
              <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Legenda</p>
              <div className="grid grid-cols-2 gap-1">
                {(Object.keys(CLASS_COLORS) as LandUseClass[]).map((cls) => (
                  <div key={cls} className="flex items-center gap-1.5 text-xs text-slate-400">
                    <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: CLASS_COLORS[cls] }} />
                    {CLASS_LABELS[cls]}
                  </div>
                ))}
              </div>
            </div>

            {/* Segment list */}
            <div className="flex-1 overflow-y-auto">
              {autoSegments ? (
                autoSegments.map((seg) => (
                  <div
                    key={seg.id}
                    className={`p-3 border-b border-slate-800 hover:bg-slate-800/50 cursor-pointer transition ${
                      highlightedSegment === seg.id ? "bg-slate-800/70" : ""
                    }`}
                    onMouseEnter={() => setHighlightedSegment(seg.id)}
                    onMouseLeave={() => setHighlightedSegment(null)}
                  >
                    {/* Class + area */}
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: CLASS_COLORS[seg.finalClass] }} />
                        <span className="text-sm font-medium text-white">{CLASS_LABELS[seg.finalClass]}</span>
                      </div>
                      <span className="text-xs text-slate-400">{seg.areaPct.toFixed(1)}%</span>
                    </div>

                    {/* Gemini badge */}
                    <div className="flex items-center gap-1.5 mb-2">
                      {seg.geminiAgrees ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-green-500/20 text-green-400 border border-green-500/30">
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>
                          Gemini concorda
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-red-500/20 text-red-400 border border-red-500/30">
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
                          Sugere: {CLASS_LABELS[seg.geminiSuggestedClass || seg.heuristicClass]}
                        </span>
                      )}
                      <span className="text-xs text-slate-500">{(seg.geminiConfidence * 100).toFixed(0)}%</span>
                    </div>

                    {/* Gemini reason */}
                    {seg.geminiReason && !seg.geminiAgrees && (
                      <p className="text-xs text-slate-500 mb-2 italic">{seg.geminiReason}</p>
                    )}

                    {/* User vote buttons */}
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-500">Voce concorda?</span>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleUserVote(seg.id, true); }}
                        className={`px-2 py-1 rounded text-xs transition ${
                          seg.userAgreed === true
                            ? "bg-green-600/30 text-green-400 border border-green-500/50"
                            : "bg-slate-700/50 text-slate-400 hover:bg-slate-700"
                        }`}
                      >
                        Sim
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleUserVote(seg.id, false); }}
                        className={`px-2 py-1 rounded text-xs transition ${
                          seg.userAgreed === false
                            ? "bg-red-600/30 text-red-400 border border-red-500/50"
                            : "bg-slate-700/50 text-slate-400 hover:bg-slate-700"
                        }`}
                      >
                        Nao
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-6 text-center">
                  <p className="text-slate-500 text-sm">Clique "Auto Segmentar" para classificar automaticamente</p>
                  <p className="text-slate-600 text-xs mt-2">SAM 2 segmenta, heuristica classifica, Gemini valida</p>
                </div>
              )}
            </div>
          </>
        )}

        {/* ===== MANUAL MODE PANEL ===== */}
        {mode === "manual" && (
          <>
            <div className="p-4 border-b border-slate-700">
              <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Modo de Ponto</p>
              <div className="flex gap-2">
                <button onClick={() => setPointMode(1)} className={`flex-1 px-3 py-2.5 rounded-lg text-sm font-medium transition flex items-center justify-center gap-2 ${pointMode === 1 ? "bg-green-600/30 text-green-400 border border-green-500/50" : "bg-slate-700/50 text-slate-400 border border-transparent hover:bg-slate-700"}`}>
                  <div className="w-3 h-3 rounded-full bg-green-500" /> Foreground
                </button>
                <button onClick={() => setPointMode(0)} className={`flex-1 px-3 py-2.5 rounded-lg text-sm font-medium transition flex items-center justify-center gap-2 ${pointMode === 0 ? "bg-red-600/30 text-red-400 border border-red-500/50" : "bg-slate-700/50 text-slate-400 border border-transparent hover:bg-slate-700"}`}>
                  <div className="w-3 h-3 rounded-full bg-red-500" /> Background
                </button>
              </div>
            </div>
            <div className="p-4 border-b border-slate-700">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-400 uppercase">Pontos ({points.length})</p>
                <div className="flex gap-1.5">
                  <button onClick={() => setPoints((p) => p.slice(0, -1))} disabled={points.length === 0} className="px-2 py-1 text-xs text-slate-400 bg-slate-700/50 rounded hover:bg-slate-700 transition disabled:opacity-30">Desfazer</button>
                  <button onClick={() => { setPoints([]); setManualResult(null); setSegError(null); }} disabled={points.length === 0 && !manualResult} className="px-2 py-1 text-xs text-slate-400 bg-slate-700/50 rounded hover:bg-slate-700 transition disabled:opacity-30">Limpar</button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <span className="flex items-center gap-1.5"><div className="w-2.5 h-2.5 rounded-full bg-green-500" /><span className="text-green-400 font-medium">{fgCount} FG</span></span>
                <span className="flex items-center gap-1.5"><div className="w-2.5 h-2.5 rounded-full bg-red-500" /><span className="text-red-400 font-medium">{bgCount} BG</span></span>
              </div>
            </div>
            <div className="p-4 border-b border-slate-700">
              <button onClick={handleSegment} disabled={points.length === 0 || segmenting || !imageReady} className="w-full px-4 py-3 bg-purple-600 text-white rounded-xl font-semibold hover:bg-purple-700 transition text-sm disabled:opacity-40 flex items-center justify-center gap-2">
                {segmenting ? (<><div className="animate-spin rounded-full h-4 w-4 border-t-2 border-white" /> Processando...</>) : (<>Segmentar</>)}
              </button>
              {segError && <p className="text-red-400 text-xs mt-2">{segError}</p>}
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {manualResult ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-slate-800/50 rounded-lg p-3"><p className="text-xs text-slate-500 uppercase">Score</p><p className={`text-lg font-bold ${manualResult.score >= 0.8 ? "text-green-400" : manualResult.score >= 0.5 ? "text-yellow-400" : "text-red-400"}`}>{manualResult.score.toFixed(3)}</p></div>
                    <div className="bg-slate-800/50 rounded-lg p-3"><p className="text-xs text-slate-500 uppercase">Cobertura</p><p className="text-lg font-bold text-purple-400">{maskCoverage}%</p></div>
                    <div className="bg-slate-800/50 rounded-lg p-3"><p className="text-xs text-slate-500 uppercase">Inferencia</p><p className="text-lg font-bold text-slate-300">{(manualResult.inference_time_ms / 1000).toFixed(1)}s</p></div>
                    <div className="bg-slate-800/50 rounded-lg p-3"><p className="text-xs text-slate-500 uppercase">Resolucao</p><p className="text-lg font-bold text-slate-300">{manualResult.width}x{manualResult.height}</p></div>
                  </div>
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-slate-500 text-sm">{points.length === 0 ? "Clique na imagem para adicionar pontos" : "Clique 'Segmentar' para executar SAM 2"}</p>
                </div>
              )}
            </div>
          </>
        )}

        {/* Info footer */}
        <div className="p-3 border-t border-slate-700 text-xs text-slate-500 space-y-0.5">
          <p>Area: {fieldArea.toFixed(2)} ha | Imagem: {imageWidth}x{imageHeight} px (z{tileZoom})</p>
          <p>Fonte: Esri World Imagery</p>
        </div>
      </div>
    </div>
  );
}
