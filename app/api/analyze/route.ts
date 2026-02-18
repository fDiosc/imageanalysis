import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getStatistics } from "@/lib/cdse";
import {
  EVALSCRIPT_STATS_NDVI,
  EVALSCRIPT_STATS_RADAR,
  EVALSCRIPT_STATS_LANDSAT_NDVI,
} from "@/lib/evalscripts";
import type { NdviTimeSeriesEntry, RadarTimeSeriesEntry, MultiSensorNdviEntry } from "@/lib/types";

// ============================================================
// LOGGING HELPERS
// ============================================================

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function estimateTokensFromBase64(base64Str: string): number {
  // Gemini counts ~258 tokens per image tile (256x256px)
  // A 512x512 image = 4 tiles = ~1032 tokens
  // We estimate conservatively: each image ~1100 tokens
  return 1100;
}

function estimateGemini3FlashCost(inputTokens: number, outputTokens: number): string {
  // Gemini 3 Flash pricing (as of early 2026):
  // Input: $0.10 per 1M tokens, Output: $0.40 per 1M tokens (approximate)
  const inputCost = (inputTokens / 1_000_000) * 0.10;
  const outputCost = (outputTokens / 1_000_000) * 0.40;
  return `$${(inputCost + outputCost).toFixed(6)} (input: $${inputCost.toFixed(6)}, output: $${outputCost.toFixed(6)})`;
}

// ============================================================
// STATS PARSING HELPERS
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

function parseNdviStats(response: { data?: StatDataEntry[] }): NdviTimeSeriesEntry[] {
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

function parseRadarStats(response: { data?: StatDataEntry[] }): RadarTimeSeriesEntry[] {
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
// MAIN ANALYZE ENDPOINT
// ============================================================

export async function POST(request: NextRequest) {
  const totalStart = Date.now();

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY is not configured" }, { status: 500 });
    }

    const body = await request.json();
    const { images, fieldArea, polygon, bbox } = body;

    if (!images || images.length === 0) {
      return NextResponse.json({ error: "At least one image is required" }, { status: 400 });
    }

    // ========================================
    // LOG: Incoming request details
    // ========================================
    const totalImageBytes = images.reduce((acc: number, img: { base64: string }) => {
      return acc + (img.base64?.length || 0);
    }, 0);

    console.log("\n" + "=".repeat(80));
    console.log("[ANALYZE] === NEW ANALYSIS REQUEST ===");
    console.log(`[ANALYZE] Images received: ${images.length}`);
    console.log(`[ANALYZE] Total image payload size: ${formatBytes(totalImageBytes)}`);
    console.log(`[ANALYZE] Field area: ${fieldArea?.toFixed(2)} ha`);
    console.log(`[ANALYZE] Polygon vertices: ${polygon?.coordinates?.[0]?.length}`);
    console.log(`[ANALYZE] Image breakdown:`);

    const imagesByDate: Record<string, string[]> = {};
    for (const img of images) {
      const d = img.date as string;
      if (!imagesByDate[d]) imagesByDate[d] = [];
      imagesByDate[d].push(img.type as string);
    }
    for (const [date, types] of Object.entries(imagesByDate)) {
      console.log(`[ANALYZE]   ${date}: ${types.join(", ")}`);
    }

    // ========================================
    // STEP 1: Fetch statistical time series (Oct 1 to today)
    // ========================================
    console.log("[ANALYZE] --- Fetching Statistical Time Series ---");
    const statsStart = Date.now();
    const dateFrom = "2025-10-01T00:00:00Z";
    const dateTo = new Date().toISOString();

    let ndviTimeSeries: NdviTimeSeriesEntry[] = [];
    let radarTimeSeries: RadarTimeSeriesEntry[] = [];
    let landsatNdviTimeSeries: NdviTimeSeriesEntry[] = [];

    try {
      // Fetch S2 NDVI + S1 Radar first (primary sources)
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
      // NOTE: S3 OLCI is NOT supported by the CDSE Statistical API, only by the Process API (images).
      // S3 images still appear in the image grid but no S3 NDVI statistics are available.
      try {
        const landsatNdviResponse = await getStatistics({
          polygon,
          dateFrom,
          dateTo,
          evalscript: EVALSCRIPT_STATS_LANDSAT_NDVI,
          dataCollection: "landsat-ot-l1",
          aggregationInterval: "P5D",
          resolution: 0.0003, // ~30m in degrees for Landsat
        });
        landsatNdviTimeSeries = parseNdviStats(landsatNdviResponse as { data?: StatDataEntry[] });
      } catch (err) {
        console.warn("[ANALYZE] Landsat NDVI stats failed (non-critical):", err instanceof Error ? err.message : err);
      }

      console.log(`[ANALYZE] Stats fetched in ${Date.now() - statsStart}ms`);
      console.log(`[ANALYZE] S2 NDVI intervals: ${ndviTimeSeries.length}`);
      console.log(`[ANALYZE] S1 Radar intervals: ${radarTimeSeries.length}`);
      console.log(`[ANALYZE] Landsat NDVI intervals: ${landsatNdviTimeSeries.length}`);
    } catch (statsErr) {
      console.error(`[ANALYZE] Stats fetch FAILED after ${Date.now() - statsStart}ms:`, statsErr);
      console.log("[ANALYZE] Continuing analysis with images only (no stats)...");
    }

    // ========================================
    // Build unified multi-sensor NDVI timeline with confidence scores
    // ========================================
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
    // NOTE: S3 OLCI statistics are not available (CDSE Statistical API does not support sentinel-3-olci).
    // S3 images are still shown in the image grid for visual inspection.

    // Sort by date
    multiSensorNdvi.sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));

    // ========================================
    // STEP 2: Build enriched prompt
    // ========================================

    // Format multi-sensor NDVI time series table (unified)
    let multiSensorNdviTable = "No NDVI statistical data available.";
    if (multiSensorNdvi.length > 0) {
      const rows = multiSensorNdvi.map((e) => {
        const d = e.dateFrom.split("T")[0];
        const mean = Number(e.mean);
        const min = Number(e.min);
        const max = Number(e.max);
        const stDev = Number(e.stDev);
        return `${d} | ${e.source.padEnd(7)} | ${e.resolution.padEnd(4)} | ${e.confidence}% | ${mean.toFixed(3)} | ${min.toFixed(3)} | ${max.toFixed(3)} | ${stDev.toFixed(3)} | ${e.sampleCount}`;
      });
      multiSensorNdviTable =
        `Date       | Source  | Res  | Conf | Mean  | Min   | Max   | StDev | Samples\n` +
        `---------- | ------- | ---- | ---- | ----- | ----- | ----- | ----- | -------\n` +
        rows.join("\n");
    }

    // Format Radar time series table
    let radarTable = "No radar statistical data available.";
    if (radarTimeSeries.length > 0) {
      const rows = radarTimeSeries.map((e) => {
        const d = e.dateFrom.split("T")[0];
        return `${d} | ${Number(e.vvMean).toFixed(6)} | ${Number(e.vhMean).toFixed(6)} | ${Number(e.vvStDev).toFixed(6)} | ${Number(e.vhStDev).toFixed(6)} | ${e.sampleCount}`;
      });
      radarTable = `Date       | VV Mean  | VH Mean  | VV StDev | VH StDev | Samples\n` +
        `---------- | -------- | -------- | -------- | -------- | -------\n` +
        rows.join("\n");
    }

    const textPrompt = `You are a senior agronomist and remote sensing scientist. Your analysis MUST be grounded in established crop science literature and phenological constraints. DO NOT guess or hallucinate dates -- only derive conclusions that are physically and biologically possible.

## FIELD INFORMATION
- Area: approximately ${fieldArea?.toFixed(2) ?? "unknown"} hectares
- Location: Brazil (inferred from coordinates)
- Analysis window: October 1, 2025 to present

## MANDATORY AGRONOMIC CONSTRAINTS (DO NOT VIOLATE)

You MUST respect these biological minimums when estimating planting and harvest dates. Any estimate that violates these is WRONG:

### Brazilian Crop Cycle Durations (EMBRAPA reference values):
- **Soybeans**: Total cycle 100-150 days (early: 100-110d, medium: 110-130d, late: 130-150d)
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

- **Sugarcane**: Perennial, 12-18 month cycle, persistent high NDVI (>0.6 year-round)

- **Wheat (southern Brazil)**: Total cycle 100-130 days
  - Planting: Apr-Jun (winter crop). Harvest: Sep-Nov.

### NDVI Phenological Markers (literature-based):
- Bare soil / fallow: NDVI 0.10-0.20
- Seedling emergence (VE-V2): NDVI 0.20-0.30
- Active vegetative growth (V3-V8): NDVI 0.30-0.60 (rising ~0.01-0.015/day)
- Full canopy / reproductive (R1-R5): NDVI 0.70-0.95 (plateau)
- Senescence / maturity (R6-R8): NDVI declining from 0.7 to 0.3 over 20-30 days
- Post-harvest stubble: NDVI 0.15-0.25
- Maximum NDVI growth rate: ~0.015/day (anything faster suggests data artifact or irrigation effect)

### HOW TO ESTIMATE PLANTING DATE:
- Find the date where NDVI first rises above 0.20-0.25 consistently (emergence)
- Subtract 7-14 days for germination = estimated planting date
- Cross-validate: from planting date, the NDVI should reach 0.7+ within 60-80 days for soy

### HOW TO ESTIMATE HARVEST DATE:
- Find the date where NDVI drops below 0.40 after the peak plateau
- That is approximately R7-R8 (physiological maturity to harvest)
- Cross-validate: harvest date - planting date MUST be >= minimum cycle duration

### CROSS-VALIDATION RULE:
If (harvest_date - planting_date) < minimum_cycle_days for the identified crop, your estimate is WRONG. Revise it. If the data window doesn't cover the full cycle, say "not yet determinable" rather than guess.

## DATA PROVIDED

### A) MULTI-SENSOR NDVI TIME SERIES (Statistical API, unified timeline)
This table merges NDVI data from 2 optical sensors into a single chronological timeline. Each row has a "Source" column and a "Conf" (confidence) score:
- **S2** (Sentinel-2 L2A): 10m resolution, SCL cloud-masked, 95% confidence. Gold standard.
- **Landsat** (Landsat 8-9 L1): 30m resolution, BQA cloud-masked, 85% confidence. NOTE: Landsat L1 is NOT atmospherically corrected (TOA reflectance). NDVI values may be 0.05-0.15 higher than S2 L2A for the same vegetation. Adjust mentally when comparing.

When sensors disagree, trust S2 > Landsat. If S2 has a gap but Landsat shows a consistent trend, the trend is likely real.

**Multi-Sensor NDVI (sorted chronologically):**
${multiSensorNdviTable}

**Radar Backscatter Time Series (Sentinel-1 GRD - 100% cloud-independent):**
${radarTable}

### B) SATELLITE IMAGES (visual evidence, may have cloud artifacts)
${images.map((img: { date: string; type: string; metadata?: { cloudCover?: number } }) =>
  `- [${img.date}] ${img.type.toUpperCase()}${img.metadata?.cloudCover !== undefined ? ` (cloud cover: ${img.metadata.cloudCover}%)` : ""}`
).join("\n")}

## ANALYSIS TASKS

1. **Crop Detection**: Analyze the NDVI time series curve. Is there a clear growth-plateau-decline signature? Reference specific NDVI values and dates.

2. **Crop Type**: Match the NDVI curve timing and shape against the crop references above. Justify with cycle duration math.

3. **Planting Date Estimate**: Use the NDVI emergence threshold method. Show your calculation. Cross-validate against cycle duration.

4. **Harvest Date Estimate**: Use the NDVI decline method. If harvest hasn't occurred yet within the data window, state that explicitly and project based on cycle duration.

5. **Current Growth Stage**: Based on the latest NDVI value and where it falls on the phenological curve.

6. **NDVI Analysis**: Reference at least 5 specific data points from the table. Calculate growth rates (NDVI change per day between intervals).

7. **Radar Analysis**: Correlate VV/VH backscatter trends with the NDVI-derived crop stages.

8. **Confidence**: 0-100% based on data consistency. Reduce confidence if: insufficient data points, NDVI curve is ambiguous, radar contradicts optical, or cycle timing doesn't match known crop parameters.

## RESPONSE FORMAT (JSON only, no markdown):
{
  "summary": "2-3 sentence overall assessment with key dates and values",
  "cropDetected": true/false,
  "cropType": "crop name or null",
  "cropStage": "current phenological stage with Fehr scale if soy (e.g. R5.5 - grain filling)",
  "plantingDate": "YYYY-MM-DD or null (show your reasoning in ndviTrend)",
  "harvestDate": "YYYY-MM-DD or 'projected: YYYY-MM-DD' or 'not yet determinable'",
  "cycleDurationDays": number_or_null,
  "peakNdvi": { "value": 0.0, "date": "YYYY-MM-DD" },
  "ndviTrend": "detailed analysis with specific dates, values, and growth rate calculations",
  "radarAnalysis": "radar interpretation correlated with crop stages",
  "temporalEvolution": "month-by-month narrative grounded in the data",
  "currentStatus": "current field state based on most recent data",
  "confidence": 0-100,
  "agronomicValidation": "explicit check: does (harvest - planting) >= minimum cycle? Show the math.",
  "recommendations": ["recommendation 1", "recommendation 2"]
}`;

    // ========================================
    // LOG: Prompt details
    // ========================================
    const promptCharCount = textPrompt.length;
    const estimatedPromptTokens = Math.ceil(promptCharCount / 4); // rough 4 chars per token
    const estimatedImageTokens = images.length * estimateTokensFromBase64("");
    const totalEstInputTokens = estimatedPromptTokens + estimatedImageTokens;

    console.log("[ANALYZE] --- Prompt Details ---");
    console.log(`[ANALYZE] Prompt text length: ${formatBytes(promptCharCount)}`);
    console.log(`[ANALYZE] Estimated text tokens: ~${estimatedPromptTokens.toLocaleString()}`);
    console.log(`[ANALYZE] Estimated image tokens: ~${estimatedImageTokens.toLocaleString()} (${images.length} images x ~1100 tokens)`);
    console.log(`[ANALYZE] Total estimated input tokens: ~${totalEstInputTokens.toLocaleString()}`);
    console.log(`[ANALYZE] Multi-sensor NDVI rows: ${multiSensorNdvi.length} (S2: ${ndviTimeSeries.filter((e) => e.sampleCount > 0).length}, Landsat: ${landsatNdviTimeSeries.filter((e) => e.sampleCount > 0).length})`);
    console.log(`[ANALYZE] Radar table rows: ${radarTimeSeries.length}`);

    // Log first 500 chars of prompt for debugging
    console.log(`[ANALYZE] Prompt preview (first 500 chars):\n${textPrompt.substring(0, 500)}...`);

    // ========================================
    // STEP 3: Call Gemini 3 Flash
    // ========================================
    console.log("[ANALYZE] --- Calling Gemini 3 Flash ---");
    const geminiStart = Date.now();

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: "gemini-3-flash-preview" });

    // Build multimodal content parts
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: textPrompt },
    ];

    // Add each image as inline data
    for (const img of images) {
      parts.push({
        text: `\n--- Image: ${img.date} - ${img.type} ---`,
      });
      parts.push({
        inlineData: {
          mimeType: "image/png",
          data: (img.base64 as string).replace(/^data:image\/\w+;base64,/, ""),
        },
      });
    }

    const result = await model.generateContent(parts);
    const geminiElapsed = Date.now() - geminiStart;
    const responseText = result.response.text();

    // ========================================
    // LOG: Gemini response details
    // ========================================
    const usageMetadata = result.response.usageMetadata;
    const actualInputTokens = usageMetadata?.promptTokenCount ?? totalEstInputTokens;
    const actualOutputTokens = usageMetadata?.candidatesTokenCount ?? Math.ceil(responseText.length / 4);

    console.log("[ANALYZE] --- Gemini Response ---");
    console.log(`[ANALYZE] Gemini call duration: ${geminiElapsed}ms`);
    console.log(`[ANALYZE] Response length: ${formatBytes(responseText.length)}`);
    console.log(`[ANALYZE] Tokens used - Input: ${actualInputTokens?.toLocaleString()}, Output: ${actualOutputTokens?.toLocaleString()}`);
    console.log(`[ANALYZE] Estimated cost: ${estimateGemini3FlashCost(actualInputTokens, actualOutputTokens)}`);
    console.log(`[ANALYZE] Response preview (first 300 chars):\n${responseText.substring(0, 300)}...`);

    // ========================================
    // STEP 4: Parse response
    // ========================================
    let analysis;
    try {
      const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
      const jsonStr = jsonMatch ? jsonMatch[1].trim() : responseText.trim();
      analysis = JSON.parse(jsonStr);
    } catch {
      console.warn("[ANALYZE] Failed to parse JSON response, returning raw text");
      analysis = {
        summary: responseText,
        cropDetected: false,
        confidence: 0,
        recommendations: [],
        rawResponse: true,
      };
    }

    // Attach time series data to response for frontend display
    analysis._timeSeries = {
      ndvi: ndviTimeSeries.filter((e) => e.sampleCount > 0),
      radar: radarTimeSeries,
      landsatNdvi: landsatNdviTimeSeries.filter((e) => e.sampleCount > 0),
      multiSensorNdvi,
    };

    // ========================================
    // LOG: Final summary
    // ========================================
    const totalElapsed = Date.now() - totalStart;
    console.log("[ANALYZE] --- ANALYSIS COMPLETE ---");
    console.log(`[ANALYZE] Total duration: ${totalElapsed}ms (stats: ${Date.now() - statsStart || 'N/A'}ms, gemini: ${geminiElapsed}ms)`);
    console.log(`[ANALYZE] Crop detected: ${analysis.cropDetected}, Confidence: ${analysis.confidence}%`);
    console.log(`[ANALYZE] Crop type: ${analysis.cropType || "N/A"}, Stage: ${analysis.cropStage || "N/A"}`);
    console.log("=".repeat(80) + "\n");

    return NextResponse.json(analysis);
  } catch (error) {
    const totalElapsed = Date.now() - totalStart;
    console.error(`[ANALYZE] FATAL ERROR after ${totalElapsed}ms:`, error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
