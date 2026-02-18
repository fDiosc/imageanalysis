export interface FieldPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export type SatelliteCollection =
  | "sentinel-2-l2a"
  | "sentinel-1-grd"
  | "sentinel-3-olci"
  | "landsat-ot-l1";

export interface CatalogResult {
  id: string;
  collection: SatelliteCollection;
  datetime: string;
  cloudCover?: number;
  geometry: GeoJSON.Geometry;
  bbox: number[];
  properties: Record<string, unknown>;
}

export interface ImageDate {
  date: string;
  sentinel2: CatalogResult[];
  sentinel1: CatalogResult[];
  sentinel3: CatalogResult[];
  landsat: CatalogResult[];
  bestCloudCover?: number;
}

export interface SelectedImage {
  date: string;
  catalogId: string;
  collection: SatelliteCollection;
  cloudCover?: number;
}

export type ImageType =
  | "truecolor"
  | "ndvi"
  | "radar"
  | "s3-truecolor"
  | "s3-ndvi"
  | "landsat-truecolor"
  | "landsat-ndvi";

export interface ProcessedImage {
  date: string;
  type: ImageType;
  imageUrl: string; // blob URL or data URL
  metadata: {
    collection: string;
    cloudCover?: number;
    bbox: number[];
  };
}

export interface AnalysisRequest {
  images: {
    date: string;
    type: ImageType;
    base64: string;
    metadata: {
      collection: string;
      cloudCover?: number;
    };
  }[];
  fieldArea: number; // hectares
  polygon: FieldPolygon;
}

export interface AnalysisResult {
  summary: string;
  cropDetected: boolean;
  cropStage?: string;
  ndviTrend: string;
  radarAnalysis: string;
  recommendations: string[];
  confidence: number;
}

export type AppPhase = "draw" | "tools" | "select" | "view" | "agenticAnalysis";

// ============================================================
// Agentic Analysis Types
// ============================================================

export type CuratorModelId = "gemini-3-flash-preview" | "gemini-2.5-flash-lite";

export interface AgenticImageEntry {
  date: string;
  type: ImageType;
  base64: string;
  metadata: {
    collection: string;
    cloudCover?: number;
    bbox: number[];
  };
}

export interface CurationImageScore {
  date: string;
  type: ImageType;
  score: number;        // 0-100
  included: boolean;
  reason: string;
}

export interface CurationReport {
  totalImages: number;
  selectedImages: number;
  discardedImages: number;
  scores: CurationImageScore[];
  contextSummary: string;
  timeSeriesCleaningSummary?: string;
}

export interface AgenticCostEntry {
  model: string;
  modelLabel: string;
  inputTokens: number;
  outputTokens: number;
  inputCost: number;
  outputCost: number;
  totalCost: number;
}

export interface AgenticCostReport {
  curator: AgenticCostEntry;
  judge: AgenticCostEntry;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCost: number;
  durations: {
    fetchMs: number;
    timeseriesMs: number;
    curatorMs: number;
    judgeMs: number;
    totalMs: number;
  };
}

// Statistical API types
export interface StatInterval {
  from: string;
  to: string;
}

export interface BandStats {
  min: number;
  max: number;
  mean: number;
  stDev: number;
  sampleCount: number;
  noDataCount: number;
  percentiles?: Record<string, number>;
}

export interface NdviTimeSeriesEntry {
  dateFrom: string;
  dateTo: string;
  mean: number;
  min: number;
  max: number;
  stDev: number;
  sampleCount: number;
  noDataCount: number;
  median?: number;
}

export interface RadarTimeSeriesEntry {
  dateFrom: string;
  dateTo: string;
  vvMean: number;
  vhMean: number;
  vvStDev: number;
  vhStDev: number;
  sampleCount: number;
}

export interface MultiSensorNdviEntry {
  dateFrom: string;
  dateTo: string;
  mean: number;
  min: number;
  max: number;
  stDev: number;
  sampleCount: number;
  noDataCount: number;
  median?: number;
  source: "S2" | "S3" | "Landsat";
  confidence: number; // 0-100
  resolution: string; // e.g. "10m", "300m", "30m"
}

export interface TimeSeriesData {
  ndvi: NdviTimeSeriesEntry[];
  radar: RadarTimeSeriesEntry[];
  s3Ndvi?: NdviTimeSeriesEntry[];
  landsatNdvi?: NdviTimeSeriesEntry[];
  multiSensorNdvi?: MultiSensorNdviEntry[];
}

// ============================================================
// Field Correction Types (Auto-Correção de Talhão)
// ============================================================

export interface FieldCorrectionOptions {
  cvThreshold?: number;     // default 0.15
  minAreaHa?: number;       // default 0.5
  minCoveragePct?: number;  // default 20
  maxCoveragePct?: number;  // default 95
}

export interface FieldCorrectionStats {
  originalAreaHa: number;
  effectiveAreaHa: number;
  coveragePct: number;
  removedAreaHa: number;
}

export type CorrectionStatus = "ok" | "needs_review" | "original_ok" | "error";

export interface StageResult {
  effectivePolygon: FieldPolygon | null;
  stats: FieldCorrectionStats | null;
  status: CorrectionStatus;
  message?: string;
}

export interface GeminiQaResult {
  approved: boolean;
  confidence: number;
  reasoning: string;
  suggestedAction: "accept" | "reject" | "manual_review";
}

export interface SamDebugInfo {
  promptPointsFg: number;
  promptPointsBg: number;
  promptPointsTotal: number;
  promptPoints: number[][];     // [[x,y], ...]
  promptLabels: number[];       // [1,1,...,0,0,...]
  imageWidth: number;
  imageHeight: number;
  samImageWidth: number;        // higher-res image sent to SAM
  samImageHeight: number;
  score: number;
  maskPixelsCropland: number;
  maskPixelsTotal: number;
  maskCoveragePct: number;
  inferenceMs: number;
}

export interface FieldCorrectionResult {
  status: CorrectionStatus;
  message: string;
  effectivePolygon: FieldPolygon | null;
  stats: FieldCorrectionStats | null;
  stagesUsed: string[];       // ["variance", "sam", "gemini_qa"]
  varianceResult?: StageResult;
  samResult?: StageResult;
  samDebug?: SamDebugInfo;
  geminiQaResult?: GeminiQaResult;
}
