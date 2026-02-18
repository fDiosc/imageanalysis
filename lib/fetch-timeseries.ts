// ============================================================
// Shared time series fetching and parsing utilities
// Extracted from app/api/analyze/route.ts for reuse
// ============================================================

import { getStatistics } from "@/lib/cdse";
import {
  EVALSCRIPT_STATS_NDVI,
  EVALSCRIPT_STATS_RADAR,
  EVALSCRIPT_STATS_LANDSAT_NDVI,
} from "@/lib/evalscripts";
import type {
  FieldPolygon,
  NdviTimeSeriesEntry,
  RadarTimeSeriesEntry,
  MultiSensorNdviEntry,
} from "@/lib/types";

// ============================================================
// Stats parsing helpers
// ============================================================

interface StatBand {
  stats: {
    min: number; max: number; mean: number; stDev: number;
    sampleCount: number; noDataCount: number;
    percentiles?: Record<string, number>;
  };
}

interface StatOutput {
  bands: Record<string, StatBand>;
}

interface StatDataEntry {
  interval: { from: string; to: string };
  outputs: Record<string, StatOutput>;
  error?: unknown;
}

export function parseNdviStats(response: { data?: StatDataEntry[] }): NdviTimeSeriesEntry[] {
  const ndvi: NdviTimeSeriesEntry[] = [];
  for (const entry of response.data || []) {
    if (entry.error) continue;
    const output = entry.outputs?.ndvi;
    if (!output) continue;
    const bandKey = Object.keys(output.bands)[0];
    if (!bandKey) continue;
    const stats = output.bands[bandKey].stats;
    if (stats == null) continue;
    ndvi.push({
      dateFrom: entry.interval.from,
      dateTo: entry.interval.to,
      mean: Number(stats.mean) || 0,
      min: Number(stats.min) || 0,
      max: Number(stats.max) || 0,
      stDev: Number(stats.stDev) || 0,
      sampleCount: Number(stats.sampleCount) || 0,
      noDataCount: Number(stats.noDataCount) || 0,
      median: stats.percentiles?.["50.0"] != null ? Number(stats.percentiles["50.0"]) : undefined,
    });
  }
  return ndvi;
}

export function parseRadarStats(response: { data?: StatDataEntry[] }): RadarTimeSeriesEntry[] {
  const radar: RadarTimeSeriesEntry[] = [];
  for (const entry of response.data || []) {
    if (entry.error) continue;
    const vvOutput = entry.outputs?.vv;
    const vhOutput = entry.outputs?.vh;
    if (!vvOutput || !vhOutput) continue;
    const vvKey = Object.keys(vvOutput.bands)[0];
    const vhKey = Object.keys(vhOutput.bands)[0];
    if (!vvKey || !vhKey) continue;
    const vvStats = vvOutput.bands[vvKey].stats;
    const vhStats = vhOutput.bands[vhKey].stats;
    if (vvStats == null || vhStats == null) continue;
    radar.push({
      dateFrom: entry.interval.from,
      dateTo: entry.interval.to,
      vvMean: Number(vvStats.mean) || 0,
      vhMean: Number(vhStats.mean) || 0,
      vvStDev: Number(vvStats.stDev) || 0,
      vhStDev: Number(vhStats.stDev) || 0,
      sampleCount: Number(vvStats.sampleCount) || 0,
    });
  }
  return radar;
}

// ============================================================
// Full time series fetch pipeline
// ============================================================

export interface TimeSeriesFetchResult {
  ndviTimeSeries: NdviTimeSeriesEntry[];
  radarTimeSeries: RadarTimeSeriesEntry[];
  landsatNdviTimeSeries: NdviTimeSeriesEntry[];
  multiSensorNdvi: MultiSensorNdviEntry[];
}

/**
 * Fetch all time series data (S2 NDVI, S1 Radar, Landsat NDVI) from CDSE
 * for the period Oct 1 to today.
 */
export async function fetchAllTimeSeries(polygon: FieldPolygon): Promise<TimeSeriesFetchResult> {
  const dateFrom = "2025-10-01T00:00:00Z";
  const dateTo = new Date().toISOString();

  let ndviTimeSeries: NdviTimeSeriesEntry[] = [];
  let radarTimeSeries: RadarTimeSeriesEntry[] = [];
  let landsatNdviTimeSeries: NdviTimeSeriesEntry[] = [];

  // Fetch S2 NDVI + S1 Radar in parallel first
  const [ndviResponse, radarResponse] = await Promise.all([
    getStatistics({
      polygon,
      dateFrom,
      dateTo,
      evalscript: EVALSCRIPT_STATS_NDVI,
      dataCollection: "sentinel-2-l2a",
      aggregationInterval: "P5D",
    }),
    getStatistics({
      polygon,
      dateFrom,
      dateTo,
      evalscript: EVALSCRIPT_STATS_RADAR,
      dataCollection: "sentinel-1-grd",
      aggregationInterval: "P5D",
    }),
  ]);

  ndviTimeSeries = parseNdviStats(ndviResponse as { data?: StatDataEntry[] });
  radarTimeSeries = parseRadarStats(radarResponse as { data?: StatDataEntry[] });

  // Fetch Landsat NDVI separately (staggered to avoid rate limits)
  try {
    const landsatNdviResponse = await getStatistics({
      polygon,
      dateFrom,
      dateTo,
      evalscript: EVALSCRIPT_STATS_LANDSAT_NDVI,
      dataCollection: "landsat-ot-l1",
      aggregationInterval: "P5D",
      resolution: 0.0003,
    });
    landsatNdviTimeSeries = parseNdviStats(landsatNdviResponse as { data?: StatDataEntry[] });
  } catch (err) {
    console.warn("[TIMESERIES] Landsat NDVI stats failed (non-critical):", err instanceof Error ? err.message : err);
  }

  // Build unified multi-sensor NDVI timeline
  const multiSensorNdvi: MultiSensorNdviEntry[] = [];

  for (const e of ndviTimeSeries.filter((e) => Number(e.sampleCount) > 0)) {
    multiSensorNdvi.push({
      ...e,
      source: "S2",
      confidence: 95,
      resolution: "10m",
    });
  }
  for (const e of landsatNdviTimeSeries.filter((e) => Number(e.sampleCount) > 0)) {
    multiSensorNdvi.push({
      ...e,
      source: "Landsat",
      confidence: 85,
      resolution: "30m",
    });
  }

  multiSensorNdvi.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));

  return {
    ndviTimeSeries,
    radarTimeSeries,
    landsatNdviTimeSeries,
    multiSensorNdvi,
  };
}
