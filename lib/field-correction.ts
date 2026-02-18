/**
 * Field Correction Module (Auto-Correção de Talhão)
 *
 * Adapts the 3-layer agentic pipeline from autocorrecao.md to Next.js/CDSE:
 *  1. NDVI Temporal Variance via CDSE multi-temporal Process API
 *  2. SAM Refinement via Roboflow API
 *  3. Gemini Vision QA (orchestrator)
 *
 * The CDSE evalscript computes per-pixel temporal CV (coefficient of variation)
 * from all Sentinel-2 scenes over 18 months, returning a binary cropland mask.
 * We then do morphological cleanup, vectorization, and optional SAM/Gemini refinement.
 */

import { PNG } from "pngjs";
import { contours } from "d3-contour";
import * as turf from "@turf/turf";
import { processMultiTemporal, processImage } from "./cdse";
import { EVALSCRIPT_TRUE_COLOR } from "./evalscripts";
import type {
  FieldPolygon,
  FieldCorrectionOptions,
  FieldCorrectionStats,
  FieldCorrectionResult,
  CorrectionStatus,
  StageResult,
} from "./types";

// ============================================================
// Constants
// ============================================================

const MAX_MASK_DIMENSION = 1000; // Cap resolution to avoid excessive processing
const DEFAULT_CV_THRESHOLD = 0.15;
const DEFAULT_MIN_AREA_HA = 0.5;
const DEFAULT_MIN_COVERAGE_PCT = 20;
const DEFAULT_MAX_COVERAGE_PCT = 95;
const PERMANENT_VEG_MIN_NDVI = 0.55;
const MIN_VALID_SCENES = 5;

// ============================================================
// Multi-Temporal NDVI Variance Evalscript
// ============================================================

/**
 * Sentinel Hub evalscript with mosaicking: "ORBIT".
 * Receives ALL S2 scenes for the time range and computes per-pixel:
 * - NDVI for each cloud-free scene
 * - Temporal mean, std, min, CV
 * - Binary mask: cropland (255) if CV > threshold AND min_ndvi < 0.55
 *
 * The cvThreshold is embedded at build time via string replacement.
 */
function buildVarianceEvalscript(cvThreshold: number): string {
  return `//VERSION=3
function setup() {
  return {
    input: [{
      bands: ["B04", "B08", "SCL", "dataMask"],
      mosaicking: "ORBIT"
    }],
    output: { bands: 1, sampleType: "UINT8" }
  };
}
function evaluatePixel(samples) {
  var ndviValues = [];
  for (var i = 0; i < samples.length; i++) {
    var s = samples[i];
    if (s.dataMask === 0) continue;
    var scl = s.SCL;
    if (scl === 3 || scl === 6 || scl === 8 || scl === 9 || scl === 10 || scl === 11) continue;
    if (s.B08 + s.B04 === 0) continue;
    var ndvi = (s.B08 - s.B04) / (s.B08 + s.B04);
    if (ndvi > -0.5 && ndvi < 1.0) ndviValues.push(ndvi);
  }
  if (ndviValues.length < ${MIN_VALID_SCENES}) return [0];

  var sum = 0;
  for (var j = 0; j < ndviValues.length; j++) sum += ndviValues[j];
  var mean = sum / ndviValues.length;

  var sumSq = 0;
  for (var k = 0; k < ndviValues.length; k++) sumSq += (ndviValues[k] - mean) * (ndviValues[k] - mean);
  var std = Math.sqrt(sumSq / ndviValues.length);

  var cv = mean > 0.1 ? std / mean : 0;

  var min = ndviValues[0];
  for (var m = 1; m < ndviValues.length; m++) {
    if (ndviValues[m] < min) min = ndviValues[m];
  }

  var isPermanentVeg = min > ${PERMANENT_VEG_MIN_NDVI};
  var isCropland = (cv > ${cvThreshold}) && (!isPermanentVeg);
  return [isCropland ? 255 : 0];
}`;
}

// ============================================================
// Dimension Calculation
// ============================================================

/**
 * Calculate pixel dimensions for a bbox at approximately 10m resolution.
 * Caps at MAX_MASK_DIMENSION to prevent excessive processing.
 */
export function calculateDimensions(bbox: [number, number, number, number]): {
  width: number;
  height: number;
  pixelSizeMeters: number;
} {
  const [west, south, east, north] = bbox;
  const midLat = (south + north) / 2;
  const metersPerDegLon = 111320 * Math.cos((midLat * Math.PI) / 180);
  const metersPerDegLat = 110540;

  const widthMeters = (east - west) * metersPerDegLon;
  const heightMeters = (north - south) * metersPerDegLat;

  // Target 10m resolution
  let width = Math.ceil(widthMeters / 10);
  let height = Math.ceil(heightMeters / 10);

  // Cap dimensions
  if (width > MAX_MASK_DIMENSION || height > MAX_MASK_DIMENSION) {
    const scale = MAX_MASK_DIMENSION / Math.max(width, height);
    width = Math.ceil(width * scale);
    height = Math.ceil(height * scale);
  }

  // Ensure minimum dimensions
  width = Math.max(width, 10);
  height = Math.max(height, 10);

  const pixelSizeMeters = widthMeters / width;

  return { width, height, pixelSizeMeters };
}

// ============================================================
// Phase 1: Fetch & Decode NDVI Variance Mask
// ============================================================

/**
 * Fetch the NDVI temporal variance mask from CDSE.
 */
export async function fetchVarianceMask(
  bbox: [number, number, number, number],
  cvThreshold: number = DEFAULT_CV_THRESHOLD
): Promise<{ buffer: ArrayBuffer; width: number; height: number; pixelSizeMeters: number }> {
  const { width, height, pixelSizeMeters } = calculateDimensions(bbox);

  // 18 months ago to today
  const dateTo = new Date().toISOString();
  const dateFrom = new Date(Date.now() - 18 * 30 * 24 * 60 * 60 * 1000).toISOString();

  const evalscript = buildVarianceEvalscript(cvThreshold);

  console.log(`[FieldCorrection] Fetching variance mask: ${width}x${height} pixels, CV threshold=${cvThreshold}`);
  console.log(`[FieldCorrection] Date range: ${dateFrom.split("T")[0]} to ${dateTo.split("T")[0]}`);

  const buffer = await processMultiTemporal({
    bbox,
    dateFrom,
    dateTo,
    evalscript,
    dataCollection: "sentinel-2-l2a",
    width,
    height,
    maxCloudCoverage: 80, // Allow some cloudy scenes; SCL filtering in evalscript handles the rest
  });

  return { buffer, width, height, pixelSizeMeters };
}

/**
 * Decode a PNG ArrayBuffer into a 2D boolean mask.
 */
export function decodePngMask(buffer: ArrayBuffer): {
  mask: boolean[];
  width: number;
  height: number;
} {
  const png = PNG.sync.read(Buffer.from(buffer));
  const { width, height, data } = png;
  const mask: boolean[] = new Array(width * height);

  for (let i = 0; i < width * height; i++) {
    // PNG data is RGBA, 4 bytes per pixel. Check R channel.
    mask[i] = data[i * 4] > 127;
  }

  return { mask, width, height };
}

// ============================================================
// Morphological Operations
// ============================================================

/**
 * Binary dilation with 8-connected structuring element.
 */
function dilate(mask: boolean[], w: number, h: number): boolean[] {
  const out = new Array<boolean>(w * h).fill(false);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        // Set all 8-connected neighbors + self
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy;
            const nx = x + dx;
            if (ny >= 0 && ny < h && nx >= 0 && nx < w) {
              out[ny * w + nx] = true;
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * Binary erosion with 8-connected structuring element.
 */
function erode(mask: boolean[], w: number, h: number): boolean[] {
  const out = new Array<boolean>(w * h).fill(false);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let allSet = true;
      for (let dy = -1; dy <= 1 && allSet; dy++) {
        for (let dx = -1; dx <= 1 && allSet; dx++) {
          const ny = y + dy;
          const nx = x + dx;
          if (ny < 0 || ny >= h || nx < 0 || nx >= w || !mask[ny * w + nx]) {
            allSet = false;
          }
        }
      }
      out[y * w + x] = allSet;
    }
  }
  return out;
}

/**
 * Apply morphological closing (dilation then erosion) for N iterations.
 */
function morphClose(mask: boolean[], w: number, h: number, iterations: number): boolean[] {
  let result = mask;
  for (let i = 0; i < iterations; i++) result = dilate(result, w, h);
  for (let i = 0; i < iterations; i++) result = erode(result, w, h);
  return result;
}

/**
 * Apply morphological opening (erosion then dilation) for N iterations.
 */
function morphOpen(mask: boolean[], w: number, h: number, iterations: number): boolean[] {
  let result = mask;
  for (let i = 0; i < iterations; i++) result = erode(result, w, h);
  for (let i = 0; i < iterations; i++) result = dilate(result, w, h);
  return result;
}

/**
 * Connected component labeling via flood fill.
 * Returns array of component labels (0 = background, 1..N = components)
 * and the count of pixels in each component.
 */
function labelComponents(mask: boolean[], w: number, h: number): {
  labels: Int32Array;
  componentSizes: Map<number, number>;
} {
  const labels = new Int32Array(w * h);
  const componentSizes = new Map<number, number>();
  let nextLabel = 1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!mask[idx] || labels[idx] !== 0) continue;

      // BFS flood fill
      const label = nextLabel++;
      const queue: number[] = [idx];
      let size = 0;
      labels[idx] = label;

      while (queue.length > 0) {
        const ci = queue.pop()!;
        size++;
        const cy = Math.floor(ci / w);
        const cx = ci % w;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dy === 0 && dx === 0) continue;
            const ny = cy + dy;
            const nx = cx + dx;
            if (ny >= 0 && ny < h && nx >= 0 && nx < w) {
              const ni = ny * w + nx;
              if (mask[ni] && labels[ni] === 0) {
                labels[ni] = label;
                queue.push(ni);
              }
            }
          }
        }
      }

      componentSizes.set(label, size);
    }
  }

  return { labels, componentSizes };
}

/**
 * Clean the binary mask: morphological closing + opening, then remove small components.
 */
export function morphologicalClean(
  mask: boolean[],
  w: number,
  h: number,
  minAreaPixels: number = 50
): { cleaned: boolean[]; numComponents: number } {
  // Step 1: Morphological closing (fills small gaps) - 2 iterations
  let result = morphClose(mask, w, h, 2);

  // Step 2: Morphological opening (removes small protrusions) - 1 iteration
  result = morphOpen(result, w, h, 1);

  // Step 3: Remove small connected components
  const { labels, componentSizes } = labelComponents(result, w, h);
  const cleaned = new Array<boolean>(w * h).fill(false);
  let numComponents = 0;

  for (const [label, size] of Array.from(componentSizes.entries())) {
    if (size >= minAreaPixels) {
      numComponents++;
      for (let i = 0; i < w * h; i++) {
        if (labels[i] === label) cleaned[i] = true;
      }
    }
  }

  console.log(`[FieldCorrection] Morphological clean: ${componentSizes.size} components found, ${numComponents} kept (min ${minAreaPixels} pixels)`);

  return { cleaned, numComponents };
}

// ============================================================
// Vectorization: Raster Mask -> GeoJSON Polygon
// ============================================================

/**
 * Convert a binary mask to GeoJSON using d3-contour marching squares.
 * Transforms pixel coordinates to geographic coordinates using the bbox.
 */
export function vectorizeMask(
  mask: boolean[],
  bbox: [number, number, number, number],
  w: number,
  h: number
): GeoJSON.Geometry | null {
  const [west, south, east, north] = bbox;

  // d3-contour expects a flat number array
  const values = mask.map((v) => (v ? 1 : 0));

  // Generate contours at threshold 0.5 (separates 0 from 1)
  const contourGenerator = contours().size([w, h]).thresholds([0.5]);
  const contourPolygons = contourGenerator(values);

  if (contourPolygons.length === 0) return null;

  // The first (and only) contour at threshold 0.5
  const contour = contourPolygons[0];
  if (!contour || !contour.coordinates || contour.coordinates.length === 0) return null;

  // Transform pixel coordinates to geographic coordinates
  const transformCoords = (coords: number[][]): number[][] => {
    return coords.map(([px, py]) => {
      const lon = west + (px / w) * (east - west);
      const lat = north - (py / h) * (north - south);
      return [lon, lat];
    });
  };

  // contour.type is "MultiPolygon"
  const geoCoordinates = contour.coordinates.map((polygon: number[][][]) =>
    polygon.map((ring: number[][]) => transformCoords(ring))
  );

  if (geoCoordinates.length === 0) return null;

  if (geoCoordinates.length === 1) {
    return {
      type: "Polygon",
      coordinates: geoCoordinates[0],
    };
  }

  return {
    type: "MultiPolygon",
    coordinates: geoCoordinates,
  };
}

// ============================================================
// Intersection & Simplification
// ============================================================

/**
 * Intersect the effective polygon with the original, simplify, and compute stats.
 */
export function intersectAndSimplify(
  effectiveGeometry: GeoJSON.Geometry,
  originalPolygon: FieldPolygon
): { polygon: FieldPolygon | null; stats: FieldCorrectionStats } {
  try {
    const originalFeature = turf.polygon(originalPolygon.coordinates);
    const originalAreaHa = turf.area(originalFeature) / 10000;

    // Create feature from the effective geometry
    let effectiveFeature: GeoJSON.Feature;
    if (effectiveGeometry.type === "Polygon") {
      effectiveFeature = turf.polygon(
        (effectiveGeometry as GeoJSON.Polygon).coordinates
      );
    } else if (effectiveGeometry.type === "MultiPolygon") {
      effectiveFeature = turf.multiPolygon(
        (effectiveGeometry as GeoJSON.MultiPolygon).coordinates
      );
    } else {
      return {
        polygon: null,
        stats: {
          originalAreaHa,
          effectiveAreaHa: 0,
          coveragePct: 0,
          removedAreaHa: originalAreaHa,
        },
      };
    }

    // Intersect with original polygon
    const intersection = turf.intersect(
      turf.featureCollection([originalFeature, effectiveFeature]) as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>
    );

    if (!intersection) {
      return {
        polygon: null,
        stats: {
          originalAreaHa,
          effectiveAreaHa: 0,
          coveragePct: 0,
          removedAreaHa: originalAreaHa,
        },
      };
    }

    // Simplify (tolerance ~5m ≈ 0.00005 degrees)
    const simplified = turf.simplify(intersection, {
      tolerance: 0.00005,
      highQuality: true,
    });

    const effectiveAreaHa = turf.area(simplified) / 10000;
    const coveragePct = (effectiveAreaHa / originalAreaHa) * 100;

    // Extract the polygon coordinates
    let resultPolygon: FieldPolygon | null = null;
    const geom = simplified.geometry;

    if (geom.type === "Polygon") {
      resultPolygon = {
        type: "Polygon",
        coordinates: geom.coordinates,
      };
    } else if (geom.type === "MultiPolygon") {
      // Find the largest sub-polygon
      let maxArea = 0;
      let maxCoords: number[][][] = [];
      for (const coords of geom.coordinates) {
        const poly = turf.polygon(coords);
        const area = turf.area(poly);
        if (area > maxArea) {
          maxArea = area;
          maxCoords = coords;
        }
      }
      resultPolygon = {
        type: "Polygon",
        coordinates: maxCoords,
      };
    }

    const stats: FieldCorrectionStats = {
      originalAreaHa,
      effectiveAreaHa,
      coveragePct,
      removedAreaHa: originalAreaHa - effectiveAreaHa,
    };

    console.log(
      `[FieldCorrection] Intersection: ${coveragePct.toFixed(1)}% coverage, ` +
        `${effectiveAreaHa.toFixed(2)} ha effective / ${originalAreaHa.toFixed(2)} ha original`
    );

    return { polygon: resultPolygon, stats };
  } catch (error) {
    console.error("[FieldCorrection] Intersection failed:", error);
    return {
      polygon: null,
      stats: {
        originalAreaHa: 0,
        effectiveAreaHa: 0,
        coveragePct: 0,
        removedAreaHa: 0,
      },
    };
  }
}

// ============================================================
// Escalation Logic
// ============================================================

/**
 * Decide whether to escalate to SAM based on variance result.
 * Escalate if coverage is 20-60% or mask is fragmented (>3 parts).
 */
export function shouldEscalateToSam(
  stats: FieldCorrectionStats | null,
  numComponents: number
): boolean {
  if (!stats) return false;
  const coverage = stats.coveragePct;

  // Coverage 20-60%: ambiguous, SAM can help
  if (coverage >= 20 && coverage <= 60) return true;

  // Highly fragmented mask (>3 disconnected parts): SAM for better edges
  if (numComponents > 3) return true;

  return false;
}

// ============================================================
// SAM Integration (Local SAM 2 Server)
// ============================================================

/**
 * Generate dense foreground/background prompt points from the variance mask.
 *
 * Uses grid sampling to spread many points across the cropland area,
 * giving SAM 2 a clear understanding of what constitutes "foreground".
 * SAM 2 is purely visual — it needs many distributed points to segment
 * large regions, not just a single centroid.
 *
 * @param targetFg Target number of foreground points (default 20)
 * @param targetBg Target number of background points (default 10)
 */
export function generatePromptPoints(
  mask: boolean[],
  w: number,
  h: number,
  targetFg: number = 20,
  targetBg: number = 10
): { points: number[][]; labels: number[] } {
  // Count foreground and background pixels
  let fgCount = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) fgCount++;
  }
  const bgCount = mask.length - fgCount;

  // Calculate grid step to get approximately targetFg foreground points.
  // If foreground covers fgFraction of the area, we need to sample
  // totalPoints = targetFg / fgFraction points from the full grid,
  // and ~targetFg of those will land on foreground pixels.
  const fgFraction = fgCount / mask.length;
  const bgFraction = bgCount / mask.length;

  // Grid step for foreground: sample from FG pixels directly
  const fgStep = Math.max(2, Math.floor(Math.sqrt(fgCount / targetFg)));
  // Grid step for background: sample from BG pixels directly
  const bgStep = Math.max(2, Math.floor(Math.sqrt(bgCount / targetBg)));

  // Sample foreground points on a grid, keeping only mask=true pixels
  const fgPoints: number[][] = [];
  for (let y = Math.floor(fgStep / 2); y < h; y += fgStep) {
    for (let x = Math.floor(fgStep / 2); x < w; x += fgStep) {
      if (mask[y * w + x]) {
        fgPoints.push([x, y]);
      }
    }
  }

  // Sample background points on a grid, keeping only mask=false pixels
  // Prioritize points near the mask boundary (more informative for SAM)
  const bgCandidates: Array<{ x: number; y: number; borderDist: number }> = [];
  for (let y = Math.floor(bgStep / 2); y < h; y += bgStep) {
    for (let x = Math.floor(bgStep / 2); x < w; x += bgStep) {
      if (!mask[y * w + x]) {
        // Calculate distance to nearest foreground pixel (approximate, check neighbors)
        let borderDist = Infinity;
        const searchRadius = Math.max(fgStep, bgStep);
        for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
          for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
            const ny = y + dy;
            const nx = x + dx;
            if (ny >= 0 && ny < h && nx >= 0 && nx < w && mask[ny * w + nx]) {
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist < borderDist) borderDist = dist;
            }
          }
        }
        bgCandidates.push({ x, y, borderDist });
      }
    }
  }

  // Sort background candidates: prefer points closer to the border (more informative)
  bgCandidates.sort((a, b) => a.borderDist - b.borderDist);
  const bgPoints: number[][] = bgCandidates
    .slice(0, targetBg * 2) // take more candidates
    .map((c) => [c.x, c.y]);

  // If we have too many fg points, subsample evenly
  let finalFg = fgPoints;
  if (fgPoints.length > targetFg * 1.5) {
    const step = Math.ceil(fgPoints.length / targetFg);
    finalFg = fgPoints.filter((_, i) => i % step === 0);
  }

  // If we have too many bg points, cap at target
  const finalBg = bgPoints.slice(0, targetBg);

  // Ensure we have at least 1 fg point (centroid fallback)
  if (finalFg.length === 0 && fgCount > 0) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) {
        xs.push(i % w);
        ys.push(Math.floor(i / w));
      }
    }
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    finalFg.push([xs[Math.floor(xs.length / 2)], ys[Math.floor(ys.length / 2)]]);
  }

  const points = [...finalFg, ...finalBg];
  const labels = [
    ...new Array(finalFg.length).fill(1),
    ...new Array(finalBg.length).fill(0),
  ];

  console.log(
    `[FieldCorrection] Generated ${finalFg.length} fg + ${finalBg.length} bg = ${points.length} prompt points ` +
    `(fgStep=${fgStep}, bgStep=${bgStep}, fgFrac=${(fgFraction * 100).toFixed(0)}%, bgFrac=${(bgFraction * 100).toFixed(0)}%)`
  );

  return { points, labels };
}

export interface SamRefinementResult {
  mask: boolean[];
  score: number;
  maskWidth: number;
  maskHeight: number;
  inferenceMs: number;
  croplandPixels: number;
  totalPixels: number;
}

/**
 * Call local SAM 2 server for segmentation refinement.
 *
 * Sends a true-color satellite image and point prompts (foreground/background)
 * derived from the variance mask. SAM 2 returns a cropland mask directly.
 *
 * Requires the Python SAM 2 server running at SAM2_SERVER_URL (default: localhost:8000).
 * See sam2-server/README for setup instructions.
 */
export async function callSamRefinement(
  imageBase64: string,
  promptPoints: number[][],
  promptLabels: number[]
): Promise<SamRefinementResult | null> {
  const serverUrl = process.env.SAM2_SERVER_URL || "http://localhost:8000";

  console.log(`[FieldCorrection] Calling local SAM 2 server at ${serverUrl}`);
  console.log(`[FieldCorrection] Prompt points: ${promptPoints.length} (fg=${promptLabels.filter(l => l === 1).length}, bg=${promptLabels.filter(l => l === 0).length})`);

  // Health check first
  try {
    const healthRes = await fetch(`${serverUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!healthRes.ok) {
      console.error("[FieldCorrection] SAM 2 server health check failed:", healthRes.status);
      return null;
    }
    const health = await healthRes.json();
    if (health.status !== "ok") {
      console.error("[FieldCorrection] SAM 2 server not ready:", health.status);
      return null;
    }
  } catch (error) {
    console.error("[FieldCorrection] SAM 2 server not reachable. Is it running? Start with: cd sam2-server && python server.py");
    console.error("[FieldCorrection]", error instanceof Error ? error.message : error);
    return null;
  }

  // Call segmentation endpoint
  try {
    const response = await fetch(`${serverUrl}/segment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image: imageBase64,
        point_coords: promptPoints,
        point_labels: promptLabels,
        multimask: true,
      }),
      signal: AbortSignal.timeout(90_000), // 90s for CPU inference
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[FieldCorrection] SAM 2 segmentation failed (${response.status}): ${text}`);
      return null;
    }

    const result = await response.json();
    const mask = result.mask as boolean[];
    const score = result.score as number;
    const inferenceMs = result.inference_time_ms as number;
    const maskWidth = result.width as number;
    const maskHeight = result.height as number;

    const croplandPixels = mask.filter(Boolean).length;
    console.log(`[FieldCorrection] SAM 2 result: ${maskWidth}x${maskHeight}, score=${score.toFixed(3)}, cropland=${croplandPixels}/${mask.length} pixels (${((croplandPixels / mask.length) * 100).toFixed(1)}%), inference=${inferenceMs.toFixed(0)}ms`);

    return {
      mask,
      score,
      maskWidth,
      maskHeight,
      inferenceMs,
      croplandPixels,
      totalPixels: mask.length,
    };
  } catch (error) {
    console.error("[FieldCorrection] SAM 2 segmentation error:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Fetch a recent true-color satellite image for the polygon area.
 * Used for SAM input and Gemini QA visualization.
 */
export async function fetchTrueColorImage(
  bbox: [number, number, number, number],
  width: number,
  height: number
): Promise<string> {
  // Last 30 days for a recent image
  const dateTo = new Date().toISOString();
  const dateFrom = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const buffer = await processImage({
    bbox,
    dateFrom,
    dateTo,
    evalscript: EVALSCRIPT_TRUE_COLOR,
    dataCollection: "sentinel-2-l2a",
    width,
    height,
  });

  // Convert to base64
  return Buffer.from(buffer).toString("base64");
}

// ============================================================
// Full Orchestrator Pipeline
// ============================================================

export interface CorrectionProgressCallback {
  (phase: string, message: string, current?: number, total?: number): void;
}

/**
 * Run the full field correction pipeline:
 *  Phase 1: NDVI Temporal Variance
 *  Phase 2: SAM Refinement (if needed)
 *  Phase 3: Gemini Vision QA (if needed)
 */
export async function runFieldCorrection(
  polygon: FieldPolygon,
  bbox: [number, number, number, number],
  fieldAreaHa: number,
  options: FieldCorrectionOptions = {},
  onProgress?: CorrectionProgressCallback,
  geminiQaFn?: (
    imageBase64: string,
    originalStats: { areaHa: number },
    effectiveStats: { areaHa: number; coveragePct: number }
  ) => Promise<{ approved: boolean; confidence: number; reasoning: string; suggestedAction: string }>
): Promise<FieldCorrectionResult> {
  const cvThreshold = options.cvThreshold ?? DEFAULT_CV_THRESHOLD;
  const minAreaHa = options.minAreaHa ?? DEFAULT_MIN_AREA_HA;
  const minCoveragePct = options.minCoveragePct ?? DEFAULT_MIN_COVERAGE_PCT;
  const maxCoveragePct = options.maxCoveragePct ?? DEFAULT_MAX_COVERAGE_PCT;

  const result: FieldCorrectionResult = {
    status: "error",
    message: "",
    effectivePolygon: null,
    stats: null,
    stagesUsed: [],
  };

  // ============================
  // PHASE 1: NDVI Temporal Variance
  // ============================
  onProgress?.("variance", "Fetching NDVI temporal variance mask from CDSE...");

  try {
    const { buffer, width, height, pixelSizeMeters } = await fetchVarianceMask(bbox, cvThreshold);

    onProgress?.("variance", "Decoding and processing mask...");

    const { mask } = decodePngMask(buffer);

    // Calculate min area in pixels
    const pixelAreaHa = (pixelSizeMeters * pixelSizeMeters) / 10000;
    const minPixels = Math.max(10, Math.ceil(minAreaHa / pixelAreaHa));

    const { cleaned, numComponents } = morphologicalClean(mask, width, height, minPixels);

    onProgress?.("variance", "Vectorizing cropland mask...");

    const geometry = vectorizeMask(cleaned, bbox, width, height);

    if (!geometry) {
      result.status = "needs_review";
      result.message = "Nenhuma area de lavoura detectada - verificar poligono";
      result.stagesUsed.push("variance");
      result.varianceResult = {
        effectivePolygon: null,
        stats: { originalAreaHa: fieldAreaHa, effectiveAreaHa: 0, coveragePct: 0, removedAreaHa: fieldAreaHa },
        status: "needs_review",
        message: result.message,
      };
      return result;
    }

    const { polygon: effectivePolygon, stats } = intersectAndSimplify(geometry, polygon);

    const varianceStage: StageResult = {
      effectivePolygon,
      stats,
      status: "ok",
    };
    result.stagesUsed.push("variance");
    result.varianceResult = varianceStage;

    // Decision: accept, escalate, or flag
    const coverage = stats.coveragePct;

    if (coverage > maxCoveragePct) {
      result.status = "original_ok";
      result.message = `Cobertura ${coverage.toFixed(0)}% - poligono original ok`;
      result.effectivePolygon = null;
      result.stats = stats;
      return result;
    }

    if (coverage < minCoveragePct) {
      // Very low coverage - needs review or escalate to Gemini QA
      result.status = "needs_review";
      result.message = `Cobertura ${coverage.toFixed(0)}% - muito baixa, revisar`;
      result.effectivePolygon = effectivePolygon;
      result.stats = stats;
      // Skip SAM, go directly to Gemini QA if available
      if (geminiQaFn) {
        onProgress?.("gemini_qa", "Validating with Gemini Vision QA...");
        await runGeminiQaPhase(result, bbox, width, height, fieldAreaHa, geminiQaFn, onProgress);
      }
      return result;
    }

    // Coverage is between minCoveragePct and maxCoveragePct
    if (coverage >= 60 && numComponents <= 3) {
      // Good coverage, clean mask - accept directly
      result.status = "ok";
      result.message = `Talhao efetivo gerado: ${coverage.toFixed(0)}% do original`;
      result.effectivePolygon = effectivePolygon;
      result.stats = stats;
      return result;
    }

    // ============================
    // PHASE 2: SAM Refinement
    // ============================
    if (shouldEscalateToSam(stats, numComponents)) {
      onProgress?.("sam", "Fetching satellite image for SAM refinement...");

      try {
        const imageBase64 = await fetchTrueColorImage(bbox, width, height);
        const { points, labels } = generatePromptPoints(cleaned, width, height);

        onProgress?.("sam", "Running SAM 2 local segmentation...");
        const samMask = await callSamRefinement(imageBase64, points, labels);

        if (samMask && samMask.length === width * height) {
          result.stagesUsed.push("sam");
          const samCleaned = morphologicalClean(samMask, width, height, minPixels);
          const samGeometry = vectorizeMask(samCleaned.cleaned, bbox, width, height);

          if (samGeometry) {
            const samIntersected = intersectAndSimplify(samGeometry, polygon);

            const samStage: StageResult = {
              effectivePolygon: samIntersected.polygon,
              stats: samIntersected.stats,
              status: "ok",
            };
            result.samResult = samStage;

            const samCoverage = samIntersected.stats.coveragePct;
            if (samCoverage >= 30 && samCoverage <= 95) {
              result.status = "ok";
              result.message = `Talhao efetivo via SAM: ${samCoverage.toFixed(0)}% do original`;
              result.effectivePolygon = samIntersected.polygon;
              result.stats = samIntersected.stats;
              return result;
            }
          }
        }
      } catch (samError) {
        console.error("[FieldCorrection] SAM phase failed:", samError);
        result.stagesUsed.push("sam");
      }
    }

    // ============================
    // PHASE 3: Gemini Vision QA
    // ============================
    if (geminiQaFn) {
      onProgress?.("gemini_qa", "Validating with Gemini Vision QA...");
      await runGeminiQaPhase(result, bbox, width, height, fieldAreaHa, geminiQaFn, onProgress);
    }

    // Final fallback: use variance result
    if (!result.effectivePolygon) {
      result.status = varianceStage.status;
      result.message = `Talhao efetivo (variancia): ${coverage.toFixed(0)}% do original`;
      result.effectivePolygon = effectivePolygon;
      result.stats = stats;
    }

    return result;
  } catch (error) {
    console.error("[FieldCorrection] Pipeline failed:", error);
    result.status = "error";
    result.message = error instanceof Error ? error.message : "Pipeline failed";
    return result;
  }
}

/**
 * Helper: Run the Gemini Vision QA phase.
 */
async function runGeminiQaPhase(
  result: FieldCorrectionResult,
  bbox: [number, number, number, number],
  width: number,
  height: number,
  fieldAreaHa: number,
  geminiQaFn: (
    imageBase64: string,
    originalStats: { areaHa: number },
    effectiveStats: { areaHa: number; coveragePct: number }
  ) => Promise<{ approved: boolean; confidence: number; reasoning: string; suggestedAction: string }>,
  onProgress?: CorrectionProgressCallback
): Promise<void> {
  try {
    onProgress?.("gemini_qa", "Fetching satellite image for QA...");
    const imageBase64 = await fetchTrueColorImage(bbox, width, height);

    const bestResult = result.samResult ?? result.varianceResult;
    if (!bestResult?.stats) return;

    onProgress?.("gemini_qa", "Running Gemini Vision QA validation...");
    const qa = await geminiQaFn(
      imageBase64,
      { areaHa: fieldAreaHa },
      { areaHa: bestResult.stats.effectiveAreaHa, coveragePct: bestResult.stats.coveragePct }
    );

    result.stagesUsed.push("gemini_qa");
    result.geminiQaResult = {
      approved: qa.approved,
      confidence: qa.confidence,
      reasoning: qa.reasoning,
      suggestedAction: qa.suggestedAction as "accept" | "reject" | "manual_review",
    };

    if (qa.approved && qa.suggestedAction === "accept") {
      result.status = bestResult.status;
      result.message = `Validado por Gemini QA (${(qa.confidence * 100).toFixed(0)}% confianca): ${qa.reasoning}`;
      result.effectivePolygon = bestResult.effectivePolygon;
      result.stats = bestResult.stats;
    } else {
      result.status = "needs_review";
      result.message = `Gemini QA: ${qa.reasoning}`;
      result.effectivePolygon = bestResult.effectivePolygon;
      result.stats = bestResult.stats;
    }
  } catch (error) {
    console.error("[FieldCorrection] Gemini QA phase failed:", error);
    // Fallback: use the best available result
    const bestResult = result.samResult ?? result.varianceResult;
    if (bestResult) {
      result.effectivePolygon = bestResult.effectivePolygon;
      result.stats = bestResult.stats;
      result.status = bestResult.status;
      result.message = `Fallback (QA falhou): ${bestResult.stats?.coveragePct.toFixed(0)}% cobertura`;
    }
  }
}
