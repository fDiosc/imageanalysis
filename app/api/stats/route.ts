import { NextRequest, NextResponse } from "next/server";
import { getStatistics } from "@/lib/cdse";
import {
  EVALSCRIPT_STATS_NDVI,
  EVALSCRIPT_STATS_RADAR,
  EVALSCRIPT_STATS_LANDSAT_NDVI,
} from "@/lib/evalscripts";
import type { NdviTimeSeriesEntry, RadarTimeSeriesEntry } from "@/lib/types";

interface StatBand {
  stats: {
    min: number;
    max: number;
    mean: number;
    stDev: number;
    sampleCount: number;
    noDataCount: number;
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

function parseNdviEntries(response: { data?: StatDataEntry[] }): NdviTimeSeriesEntry[] {
  const result: NdviTimeSeriesEntry[] = [];
  for (const entry of response.data || []) {
    if (entry.error) continue;
    const ndviOutput = entry.outputs?.ndvi;
    if (!ndviOutput) continue;
    const bandKey = Object.keys(ndviOutput.bands)[0];
    if (!bandKey) continue;
    const stats = ndviOutput.bands[bandKey].stats;
    if (stats == null) continue;
    result.push({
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
  return result;
}

function parseRadarEntries(response: { data?: StatDataEntry[] }): RadarTimeSeriesEntry[] {
  const result: RadarTimeSeriesEntry[] = [];
  for (const entry of response.data || []) {
    if (entry.error) continue;
    const vvOutput = entry.outputs?.vv;
    const vhOutput = entry.outputs?.vh;
    if (!vvOutput || !vhOutput) continue;
    const vvBandKey = Object.keys(vvOutput.bands)[0];
    const vhBandKey = Object.keys(vhOutput.bands)[0];
    if (!vvBandKey || !vhBandKey) continue;
    const vvStats = vvOutput.bands[vvBandKey].stats;
    const vhStats = vhOutput.bands[vhBandKey].stats;
    if (vvStats == null || vhStats == null) continue;
    result.push({
      dateFrom: entry.interval.from,
      dateTo: entry.interval.to,
      vvMean: Number(vvStats.mean) || 0,
      vhMean: Number(vhStats.mean) || 0,
      vvStDev: Number(vvStats.stDev) || 0,
      vhStDev: Number(vhStats.stDev) || 0,
      sampleCount: Number(vvStats.sampleCount) || 0,
    });
  }
  return result;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { polygon, dateFrom, dateTo, aggregationInterval = "P5D" } = body;

    if (!polygon || !dateFrom || !dateTo) {
      return NextResponse.json(
        { error: "polygon, dateFrom, and dateTo are required" },
        { status: 400 }
      );
    }

    console.log(`[STATS] Fetching multi-sensor time series from ${dateFrom} to ${dateTo} with interval ${aggregationInterval}`);
    const startTime = Date.now();

    // Fetch S2 NDVI + S1 Radar in parallel (primary sources)
    const [ndviResponse, radarResponse] = await Promise.all([
      getStatistics({
        polygon,
        dateFrom,
        dateTo,
        evalscript: EVALSCRIPT_STATS_NDVI,
        dataCollection: "sentinel-2-l2a",
        aggregationInterval,
      }).catch((err) => {
        console.error("[STATS] S2 NDVI stats failed:", err.message);
        return { data: [] };
      }),
      getStatistics({
        polygon,
        dateFrom,
        dateTo,
        evalscript: EVALSCRIPT_STATS_RADAR,
        dataCollection: "sentinel-1-grd",
        aggregationInterval,
      }).catch((err) => {
        console.error("[STATS] S1 Radar stats failed:", err.message);
        return { data: [] };
      }),
    ]);

    // Fetch Landsat separately (staggered to avoid rate limits)
    // NOTE: S3 OLCI is NOT supported by the CDSE Statistical API -- only images work.
    let landsatResponse: { data?: StatDataEntry[] } = { data: [] };
    try {
      landsatResponse = await getStatistics({
        polygon,
        dateFrom,
        dateTo,
        evalscript: EVALSCRIPT_STATS_LANDSAT_NDVI,
        dataCollection: "landsat-ot-l1",
        aggregationInterval,
        resolution: 0.0003, // ~30m in degrees for Landsat
      }) as { data?: StatDataEntry[] };
    } catch (err) {
      console.error("[STATS] Landsat NDVI stats failed:", err instanceof Error ? err.message : err);
    }

    const ndvi = parseNdviEntries(ndviResponse as { data?: StatDataEntry[] });
    const radar = parseRadarEntries(radarResponse as { data?: StatDataEntry[] });
    const landsatNdvi = parseNdviEntries(landsatResponse);

    const elapsed = Date.now() - startTime;
    console.log(`[STATS] Completed in ${elapsed}ms - S2 NDVI: ${ndvi.length}, S1 Radar: ${radar.length}, Landsat NDVI: ${landsatNdvi.length}`);

    return NextResponse.json({ ndvi, radar, landsatNdvi });
  } catch (error) {
    console.error("[STATS] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
