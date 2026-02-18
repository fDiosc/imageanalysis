// ============================================================
// Agentic Analysis Orchestrator (SSE Streaming)
// Fetches ALL images from CDSE, sends to Curator, then Judge
// ============================================================

import { NextRequest } from "next/server";
import { processImage } from "@/lib/cdse";
import { fetchAllTimeSeries } from "@/lib/fetch-timeseries";
import { runCurator } from "@/server/agents/curator";
import { runJudge } from "@/server/agents/judge";
import { calculateCost, logCostReport } from "@/lib/pricing";
import type { CostReport } from "@/lib/pricing";
import type {
  FieldPolygon,
  ImageType,
  ImageDate,
  AgenticImageEntry,
  CuratorModelId,
} from "@/lib/types";
import {
  EVALSCRIPT_TRUE_COLOR,
  EVALSCRIPT_NDVI,
  EVALSCRIPT_RADAR,
  EVALSCRIPT_S3_NDVI,
  EVALSCRIPT_LANDSAT_NDVI,
} from "@/lib/evalscripts";

// ============================================================
// Image type -> evalscript + collection mapping
// ============================================================

const IMAGE_TYPE_CONFIG: Record<
  ImageType,
  { evalscript: string; collection: string }
> = {
  truecolor: { evalscript: EVALSCRIPT_TRUE_COLOR, collection: "sentinel-2-l2a" },
  ndvi: { evalscript: EVALSCRIPT_NDVI, collection: "sentinel-2-l2a" },
  radar: { evalscript: EVALSCRIPT_RADAR, collection: "sentinel-1-grd" },
  "s3-truecolor": { evalscript: EVALSCRIPT_TRUE_COLOR, collection: "sentinel-3-olci" }, // fallback, not typically fetched
  "s3-ndvi": { evalscript: EVALSCRIPT_S3_NDVI, collection: "sentinel-3-olci" },
  "landsat-truecolor": { evalscript: EVALSCRIPT_TRUE_COLOR, collection: "landsat-ot-l1" }, // fallback
  "landsat-ndvi": { evalscript: EVALSCRIPT_LANDSAT_NDVI, collection: "landsat-ot-l1" },
};

// ============================================================
// SSE helper
// ============================================================

function sseEncode(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ============================================================
// Determine which image types to fetch for each date
// ============================================================

interface ImageFetchTask {
  date: string;
  type: ImageType;
  collection: string;
  cloudCover?: number;
}

function buildFetchTasks(availableDates: ImageDate[]): ImageFetchTask[] {
  const tasks: ImageFetchTask[] = [];

  for (const dateInfo of availableDates) {
    const date = dateInfo.date;

    // S2 data -> fetch truecolor + ndvi
    if (dateInfo.sentinel2?.length > 0) {
      const bestCC = dateInfo.bestCloudCover;
      tasks.push({ date, type: "truecolor", collection: "sentinel-2-l2a", cloudCover: bestCC });
      tasks.push({ date, type: "ndvi", collection: "sentinel-2-l2a", cloudCover: bestCC });
    }

    // S1 data -> fetch radar
    if (dateInfo.sentinel1?.length > 0) {
      tasks.push({ date, type: "radar", collection: "sentinel-1-grd" });
    }

    // Landsat data -> fetch landsat-ndvi
    if (dateInfo.landsat?.length > 0) {
      tasks.push({ date, type: "landsat-ndvi", collection: "landsat-ot-l1" });
    }

    // S3 data -> fetch s3-ndvi
    if (dateInfo.sentinel3?.length > 0) {
      tasks.push({ date, type: "s3-ndvi", collection: "sentinel-3-olci" });
    }
  }

  return tasks;
}

// ============================================================
// Batch-fetch images from CDSE with concurrency control
// ============================================================

async function fetchAllImages(
  tasks: ImageFetchTask[],
  bbox: [number, number, number, number],
  sendProgress: (current: number, total: number) => void,
): Promise<AgenticImageEntry[]> {
  const CONCURRENCY = 5;
  const STAGGER_MS = 200;
  const images: AgenticImageEntry[] = [];
  let completed = 0;

  // Process in batches
  for (let i = 0; i < tasks.length; i += CONCURRENCY) {
    const batch = tasks.slice(i, i + CONCURRENCY);

    const batchPromises = batch.map(async (task, batchIdx) => {
      // Stagger within batch
      if (batchIdx > 0) {
        await new Promise((resolve) => setTimeout(resolve, batchIdx * STAGGER_MS));
      }

      try {
        const config = IMAGE_TYPE_CONFIG[task.type];
        const dateFrom = `${task.date}T00:00:00Z`;
        const dateTo = `${task.date}T23:59:59Z`;

        const imageBuffer = await processImage({
          bbox,
          dateFrom,
          dateTo,
          evalscript: config.evalscript,
          dataCollection: config.collection,
          width: 512,
          height: 512,
          format: "image/png",
        });

        // Convert ArrayBuffer to base64
        const base64 = Buffer.from(imageBuffer).toString("base64");
        const dataUrl = `data:image/png;base64,${base64}`;

        images.push({
          date: task.date,
          type: task.type,
          base64: dataUrl,
          metadata: {
            collection: task.collection,
            cloudCover: task.cloudCover,
            bbox: Array.from(bbox),
          },
        });
      } catch (err) {
        console.warn(`[AGENTIC] Failed to fetch ${task.date} ${task.type}:`, err instanceof Error ? err.message : err);
        // Skip failed images, don't abort the whole pipeline
      }

      completed++;
      sendProgress(completed, tasks.length);
    });

    await Promise.all(batchPromises);
  }

  return images;
}

// ============================================================
// Main SSE endpoint
// ============================================================

export async function POST(request: NextRequest) {
  const totalStart = Date.now();

  try {
    const body = await request.json();
    const {
      polygon,
      bbox,
      fieldArea,
      availableDates,
      curatorModel = "gemini-2.5-flash-lite",
    } = body as {
      polygon: FieldPolygon;
      bbox: [number, number, number, number];
      fieldArea: number;
      availableDates: ImageDate[];
      curatorModel?: CuratorModelId;
    };

    if (!polygon || !bbox || !availableDates || availableDates.length === 0) {
      return new Response(
        JSON.stringify({ error: "polygon, bbox, and availableDates are required" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // Build the list of images to fetch
    const fetchTasks = buildFetchTasks(availableDates);
    console.log(`\n${"=".repeat(80)}`);
    console.log(`[AGENTIC] === NEW AGENTIC ANALYSIS ===`);
    console.log(`[AGENTIC] Available dates: ${availableDates.length}`);
    console.log(`[AGENTIC] Images to fetch: ${fetchTasks.length}`);
    console.log(`[AGENTIC] Field area: ${fieldArea?.toFixed(2)} ha`);
    console.log(`[AGENTIC] Curator model: ${curatorModel}`);

    // Create SSE stream
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(sseEncode(event, data)));
          } catch {
            // Stream may be closed
          }
        };

        try {
          // =============================================
          // PHASE 1: Fetch ALL images from CDSE
          // =============================================
          const fetchStart = Date.now();
          send("progress", {
            phase: "fetching",
            current: 0,
            total: fetchTasks.length,
            message: `Fetching ${fetchTasks.length} images from CDSE...`,
          });

          const allImages = await fetchAllImages(
            fetchTasks,
            bbox,
            (current, total) => {
              send("progress", {
                phase: "fetching",
                current,
                total,
                message: `Fetching images: ${current}/${total}...`,
              });
            }
          );
          const fetchMs = Date.now() - fetchStart;
          console.log(`[AGENTIC] Fetched ${allImages.length}/${fetchTasks.length} images in ${fetchMs}ms`);

          if (allImages.length === 0) {
            send("error", { message: "No images could be fetched from CDSE" });
            controller.close();
            return;
          }

          // =============================================
          // PHASE 2: Fetch time series
          // =============================================
          const tsStart = Date.now();
          send("progress", {
            phase: "timeseries",
            message: "Fetching NDVI + Radar time series statistics...",
          });

          let timeSeriesResult;
          try {
            timeSeriesResult = await fetchAllTimeSeries(polygon);
          } catch (err) {
            console.error("[AGENTIC] Time series fetch failed:", err);
            timeSeriesResult = {
              ndviTimeSeries: [],
              radarTimeSeries: [],
              landsatNdviTimeSeries: [],
              multiSensorNdvi: [],
            };
          }
          const timeseriesMs = Date.now() - tsStart;
          console.log(`[AGENTIC] Time series fetched in ${timeseriesMs}ms (NDVI: ${timeSeriesResult.multiSensorNdvi.length} points, Radar: ${timeSeriesResult.radarTimeSeries.length} points)`);

          // =============================================
          // PHASE 3: Curator Agent
          // =============================================
          const curatorStart = Date.now();
          send("progress", {
            phase: "curator",
            message: `Curator Agent evaluating ${allImages.length} images with ${curatorModel}...`,
          });

          const curatorResult = await runCurator({
            images: allImages,
            multiSensorNdvi: timeSeriesResult.multiSensorNdvi,
            radarTimeSeries: timeSeriesResult.radarTimeSeries,
            fieldArea,
            model: curatorModel,
          });
          const curatorMs = Date.now() - curatorStart;
          console.log(`[AGENTIC] Curator completed in ${curatorMs}ms: ${curatorResult.curatedImages.length}/${allImages.length} images selected`);

          // Send curation report to frontend
          send("curation", {
            selected: curatorResult.curatedImages.length,
            total: allImages.length,
            report: curatorResult.curationReport,
          });

          // =============================================
          // PHASE 4: Judge Agent
          // =============================================
          const judgeStart = Date.now();
          send("progress", {
            phase: "judge",
            message: `Judge Agent analyzing ${curatorResult.curatedImages.length} curated images...`,
          });

          const judgeResult = await runJudge({
            curatedImages: curatorResult.curatedImages,
            multiSensorNdvi: timeSeriesResult.multiSensorNdvi,
            radarTimeSeries: timeSeriesResult.radarTimeSeries,
            fieldArea,
            curatorContextSummary: curatorResult.curationReport.contextSummary,
          });
          const judgeMs = Date.now() - judgeStart;
          console.log(`[AGENTIC] Judge completed in ${judgeMs}ms`);

          // =============================================
          // PHASE 5: Cost Report
          // =============================================
          const totalMs = Date.now() - totalStart;

          const curatorCost = calculateCost(
            curatorResult.tokenUsage.model,
            curatorResult.tokenUsage.inputTokens,
            curatorResult.tokenUsage.outputTokens
          );
          const judgeCost = calculateCost(
            judgeResult.tokenUsage.model,
            judgeResult.tokenUsage.inputTokens,
            judgeResult.tokenUsage.outputTokens
          );

          const costReport: CostReport = {
            curator: curatorCost,
            judge: judgeCost,
            totalInputTokens: curatorCost.inputTokens + judgeCost.inputTokens,
            totalOutputTokens: curatorCost.outputTokens + judgeCost.outputTokens,
            totalCost: curatorCost.totalCost + judgeCost.totalCost,
            durations: {
              fetchMs,
              timeseriesMs,
              curatorMs,
              judgeMs,
              totalMs,
            },
          };

          // Log cost report to console
          logCostReport(costReport);

          // Attach time series to analysis
          const analysisWithTimeSeries = {
            ...judgeResult.analysis,
            _timeSeries: {
              ndvi: timeSeriesResult.ndviTimeSeries.filter((e) => e.sampleCount > 0),
              radar: timeSeriesResult.radarTimeSeries,
              landsatNdvi: timeSeriesResult.landsatNdviTimeSeries.filter((e) => e.sampleCount > 0),
              multiSensorNdvi: timeSeriesResult.multiSensorNdvi,
            },
          };

          // Send final result
          send("result", {
            analysis: analysisWithTimeSeries,
            curationReport: curatorResult.curationReport,
            costReport,
          });

          controller.close();
        } catch (err) {
          console.error("[AGENTIC] Pipeline error:", err);
          send("error", {
            message: err instanceof Error ? err.message : "Unknown error in agentic pipeline",
          });
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    console.error("[AGENTIC] Request error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
