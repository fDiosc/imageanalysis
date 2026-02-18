// ============================================================
// Field Correction API Route (SSE Streaming)
// 3-phase pipeline: Variance -> SAM -> Gemini QA
// ============================================================

import { NextRequest } from "next/server";
import {
  fetchVarianceMask,
  decodePngMask,
  morphologicalClean,
  vectorizeMask,
  intersectAndSimplify,
  shouldEscalateToSam,
  fetchTrueColorImage,
  generatePromptPoints,
  callSamRefinement,
  calculateDimensions,
} from "@/lib/field-correction";
import { runCorrectionQa } from "@/server/agents/correction-qa";
import type { FieldPolygon, FieldCorrectionResult, StageResult, SamDebugInfo } from "@/lib/types";

// ============================================================
// SSE helper
// ============================================================

function sseEncode(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ============================================================
// POST handler
// ============================================================

export async function POST(request: NextRequest) {
  const body = await request.json();
  const polygon = body.polygon as FieldPolygon;
  const bbox = body.bbox as [number, number, number, number];
  const fieldArea = body.fieldArea as number;
  const cvThreshold = (body.cvThreshold as number) ?? 0.15;
  const minAreaHa = (body.minAreaHa as number) ?? 0.5;
  const minCoveragePct = (body.minCoveragePct as number) ?? 20;
  const maxCoveragePct = (body.maxCoveragePct as number) ?? 95;
  const forceFullPipeline = Boolean(body.forceFullPipeline);

  if (!polygon || !bbox) {
    return new Response(JSON.stringify({ error: "polygon and bbox are required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // SSE stream
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(sseEncode(event, data)));
      };

      const result: FieldCorrectionResult = {
        status: "error",
        message: "",
        effectivePolygon: null,
        stats: null,
        stagesUsed: [],
      };

      const startTime = Date.now();

      try {
        // ============================
        // PHASE 1: NDVI Temporal Variance
        // ============================
        send("progress", {
          phase: "variance",
          message: "Buscando mascara de variancia NDVI temporal via CDSE...",
        });

        const { buffer, width, height, pixelSizeMeters } = await fetchVarianceMask(bbox, cvThreshold);

        send("progress", {
          phase: "variance",
          message: `Mascara recebida (${width}x${height} pixels). Processando...`,
        });

        const { mask } = decodePngMask(buffer);

        // Calculate min area in pixels
        const pixelAreaHa = (pixelSizeMeters * pixelSizeMeters) / 10000;
        const minPixels = Math.max(10, Math.ceil(minAreaHa / pixelAreaHa));

        const { cleaned, numComponents } = morphologicalClean(mask, width, height, minPixels);

        send("progress", {
          phase: "variance",
          message: `Limpeza morfologica: ${numComponents} componentes encontrados. Vetorizando...`,
        });

        const geometry = vectorizeMask(cleaned, bbox, width, height);

        if (!geometry) {
          result.status = "needs_review";
          result.message = "Nenhuma area de lavoura detectada - verificar poligono";
          result.stagesUsed.push("variance");
          result.varianceResult = {
            effectivePolygon: null,
            stats: {
              originalAreaHa: fieldArea,
              effectiveAreaHa: 0,
              coveragePct: 0,
              removedAreaHa: fieldArea,
            },
            status: "needs_review",
            message: result.message,
          };
          send("result", result);
          controller.close();
          return;
        }

        const { polygon: effectivePolygon, stats } = intersectAndSimplify(geometry, polygon);

        const varianceStage: StageResult = {
          effectivePolygon,
          stats,
          status: "ok",
        };
        result.stagesUsed.push("variance");
        result.varianceResult = varianceStage;

        const coverage = stats.coveragePct;

        send("progress", {
          phase: "variance",
          message: `Variancia completa: ${coverage.toFixed(0)}% cobertura, ${stats.effectiveAreaHa.toFixed(1)} ha efetivos`,
        });

        // Always keep the effective polygon for visualization
        result.effectivePolygon = effectivePolygon;
        result.stats = stats;

        // Decision: accept, escalate, or flag
        // When forceFullPipeline=true, we never short-circuit - always run SAM + Gemini QA
        if (!forceFullPipeline) {
          if (coverage > maxCoveragePct) {
            result.status = "original_ok";
            result.message = `Cobertura ${coverage.toFixed(0)}% - variancia nao detectou areas a remover. Use "Pipeline Completo" para refinar com SAM e Gemini.`;
            send("result", result);
            controller.close();
            return;
          }

          if (coverage >= 60 && numComponents <= 3) {
            result.status = "ok";
            result.message = `Talhao efetivo gerado: ${coverage.toFixed(0)}% do original`;
            send("result", result);
            controller.close();
            return;
          }
        }

        // ============================
        // PHASE 2: SAM Refinement
        // ============================
        let samSucceeded = false;
        const runSam = forceFullPipeline || (shouldEscalateToSam(stats, numComponents) && coverage >= minCoveragePct);

        if (runSam) {
          send("progress", {
            phase: "sam",
            message: "Escalando para SAM 2 local para refinamento de bordas...",
          });

          try {
            // Calculate higher-res dimensions for SAM (2-3x variance, capped at 512px)
            const samScale = Math.min(3, 512 / Math.max(width, height));
            const samWidth = Math.round(width * samScale);
            const samHeight = Math.round(height * samScale);

            send("progress", {
              phase: "sam",
              message: `Buscando imagem true-color ${samWidth}x${samHeight} px para SAM 2...`,
            });
            const imageBase64 = await fetchTrueColorImage(bbox, samWidth, samHeight);

            // Generate prompt points at variance mask resolution
            const { points: rawPoints, labels } = generatePromptPoints(cleaned, width, height);

            // Scale prompt coordinates to match the higher-res SAM image
            const scaledPoints = rawPoints.map(([x, y]) => [
              Math.round(x * samScale),
              Math.round(y * samScale),
            ]);

            const fgCount = labels.filter((l) => l === 1).length;
            const bgCount = labels.filter((l) => l === 0).length;

            send("progress", {
              phase: "sam",
              message: `Enviando imagem ${samWidth}x${samHeight} + ${scaledPoints.length} pontos (${fgCount} fg, ${bgCount} bg) para SAM 2 (CPU)...`,
            });
            const samResult2 = await callSamRefinement(imageBase64, scaledPoints, labels);

            result.stagesUsed.push("sam");

            if (samResult2 && samResult2.mask.length === samWidth * samHeight) {
              // Build SAM debug info
              const samDebug: SamDebugInfo = {
                promptPointsFg: fgCount,
                promptPointsBg: bgCount,
                promptPointsTotal: scaledPoints.length,
                promptPoints: scaledPoints,
                promptLabels: labels,
                imageWidth: width,
                imageHeight: height,
                samImageWidth: samWidth,
                samImageHeight: samHeight,
                score: samResult2.score,
                maskPixelsCropland: samResult2.croplandPixels,
                maskPixelsTotal: samResult2.totalPixels,
                maskCoveragePct: (samResult2.croplandPixels / samResult2.totalPixels) * 100,
                inferenceMs: samResult2.inferenceMs,
              };
              result.samDebug = samDebug;

              // Send debug info via SSE
              send("progress", {
                phase: "sam",
                message: `SAM 2 inferencia: score=${samResult2.score.toFixed(3)}, mascara=${samDebug.maskCoveragePct.toFixed(1)}% pixels, ${samResult2.inferenceMs.toFixed(0)}ms`,
                debug: samDebug,
              });

              // Downscale SAM mask back to variance dimensions for morphological processing
              const downscaledMask: boolean[] = new Array(width * height);
              for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                  // Nearest-neighbor downscale
                  const sx = Math.min(Math.round(x * samScale), samWidth - 1);
                  const sy = Math.min(Math.round(y * samScale), samHeight - 1);
                  downscaledMask[y * width + x] = samResult2.mask[sy * samWidth + sx];
                }
              }

              // SAM 2 returns the cropland mask directly (foreground = cropland)
              const samCleaned = morphologicalClean(downscaledMask, width, height, minPixels);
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
                send("progress", {
                  phase: "sam",
                  message: `SAM 2 completo: ${samCoverage.toFixed(0)}% cobertura, ${samIntersected.stats.effectiveAreaHa.toFixed(1)} ha efetivos`,
                });

                if (samCoverage >= 20 && samCoverage <= 98) {
                  result.status = "ok";
                  result.message = `Talhao efetivo via SAM 2: ${samCoverage.toFixed(0)}% do original`;
                  result.effectivePolygon = samIntersected.polygon;
                  result.stats = samIntersected.stats;
                  samSucceeded = true;
                }
              } else {
                send("progress", {
                  phase: "sam",
                  message: "SAM 2 mascara nao gerou geometria valida. Escalando para Gemini QA...",
                });
              }
            } else {
              send("progress", {
                phase: "sam",
                message: samResult2
                  ? `SAM 2 retornou mascara com tamanho incorreto (${samResult2.mask.length} vs ${samWidth * samHeight}). Escalando para Gemini QA...`
                  : "SAM 2 server nao disponivel ou nao retornou mascara. Escalando para Gemini QA...",
              });
            }
          } catch (samError) {
            console.error("[FieldCorrection] SAM phase failed:", samError);
            send("progress", {
              phase: "sam",
              message: `SAM falhou: ${samError instanceof Error ? samError.message : "Unknown error"}. Escalando para Gemini QA...`,
            });
            result.stagesUsed.push("sam");
          }

          if (samSucceeded && !forceFullPipeline) {
            send("result", result);
            controller.close();
            return;
          }
        }

        // ============================
        // PHASE 3: Gemini Vision QA
        // ============================
        const runQa = forceFullPipeline || !samSucceeded;

        if (!runQa) {
          send("result", result);
          controller.close();
          return;
        }

        send("progress", {
          phase: "gemini_qa",
          message: "Buscando imagem para validacao Gemini Vision QA...",
        });

        try {
          const qaImageBase64 = await fetchTrueColorImage(bbox, width, height);

          const bestResult = result.samResult ?? result.varianceResult;
          if (bestResult?.stats) {
            send("progress", {
              phase: "gemini_qa",
              message: "Executando validacao com Gemini 3 Flash...",
            });

            const qaOutput = await runCorrectionQa({
              imageBase64: qaImageBase64,
              originalAreaHa: fieldArea,
              effectiveAreaHa: bestResult.stats.effectiveAreaHa,
              coveragePct: bestResult.stats.coveragePct,
              stagesUsed: result.stagesUsed,
            });

            result.stagesUsed.push("gemini_qa");
            result.geminiQaResult = qaOutput.result;

            send("progress", {
              phase: "gemini_qa",
              message: `Gemini QA: ${qaOutput.result.approved ? "Aprovado" : "Rejeitado"} (${(qaOutput.result.confidence * 100).toFixed(0)}% confianca)`,
            });

            if (qaOutput.result.approved && qaOutput.result.suggestedAction === "accept") {
              result.status = bestResult.status === "ok" ? "ok" : "needs_review";
              result.message = `Validado por Gemini QA: ${qaOutput.result.reasoning}`;
              result.effectivePolygon = bestResult.effectivePolygon;
              result.stats = bestResult.stats;
            } else {
              result.status = "needs_review";
              result.message = `Gemini QA: ${qaOutput.result.reasoning}`;
              result.effectivePolygon = bestResult.effectivePolygon;
              result.stats = bestResult.stats;
            }
          }
        } catch (qaError) {
          console.error("[FieldCorrection] Gemini QA failed:", qaError);
          // Fallback to variance result
          result.stagesUsed.push("gemini_qa");
          const bestResult = result.samResult ?? result.varianceResult;
          if (bestResult) {
            result.status = bestResult.status;
            result.effectivePolygon = bestResult.effectivePolygon;
            result.stats = bestResult.stats;
            result.message = `Fallback (QA falhou): ${bestResult.stats?.coveragePct.toFixed(0)}% cobertura`;
          }
        }

        // If we still don't have a result set, use variance
        if (!result.effectivePolygon && varianceStage.effectivePolygon) {
          result.status = "ok";
          result.message = `Talhao efetivo (variancia): ${coverage.toFixed(0)}% do original`;
          result.effectivePolygon = varianceStage.effectivePolygon;
          result.stats = varianceStage.stats;
        }

        const totalMs = Date.now() - startTime;
        console.log(`[FieldCorrection] Pipeline completed in ${(totalMs / 1000).toFixed(1)}s. Stages: ${result.stagesUsed.join(" -> ")}`);

        send("result", result);
      } catch (error) {
        console.error("[FieldCorrection] Pipeline error:", error);
        send("error", {
          message: error instanceof Error ? error.message : "Pipeline failed",
        });
      }

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
