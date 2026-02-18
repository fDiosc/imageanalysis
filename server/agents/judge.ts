// ============================================================
// Judge Agent
// Performs the final agronomic analysis on curated data
// Always uses gemini-3-flash-preview
// ============================================================

import { GoogleGenerativeAI } from "@google/generative-ai";
import { buildJudgePrompt } from "./judge-prompt";
import { JUDGE_MODEL, type TokenUsage } from "@/lib/pricing";
import type {
  AgenticImageEntry,
  MultiSensorNdviEntry,
  RadarTimeSeriesEntry,
} from "@/lib/types";

export interface JudgeInput {
  curatedImages: AgenticImageEntry[];
  multiSensorNdvi: MultiSensorNdviEntry[];
  radarTimeSeries: RadarTimeSeriesEntry[];
  fieldArea: number;
  curatorContextSummary: string;
}

export interface JudgeOutput {
  analysis: Record<string, unknown>;
  tokenUsage: TokenUsage;
}

function formatMultiSensorNdviTable(data: MultiSensorNdviEntry[]): string {
  if (data.length === 0) return "No NDVI statistical data available.";
  const rows = data.map((e) => {
    const d = e.dateFrom.split("T")[0];
    const mean = Number(e.mean);
    const min = Number(e.min);
    const max = Number(e.max);
    const stDev = Number(e.stDev);
    return `${d} | ${e.source.padEnd(7)} | ${e.resolution.padEnd(4)} | ${e.confidence}% | ${mean.toFixed(3)} | ${min.toFixed(3)} | ${max.toFixed(3)} | ${stDev.toFixed(3)} | ${e.sampleCount}`;
  });
  return (
    `Date       | Source  | Res  | Conf | Mean  | Min   | Max   | StDev | Samples\n` +
    `---------- | ------- | ---- | ---- | ----- | ----- | ----- | ----- | -------\n` +
    rows.join("\n")
  );
}

function formatRadarTable(data: RadarTimeSeriesEntry[]): string {
  if (data.length === 0) return "No radar statistical data available.";
  const rows = data.map((e) => {
    const d = e.dateFrom.split("T")[0];
    return `${d} | ${Number(e.vvMean).toFixed(6)} | ${Number(e.vhMean).toFixed(6)} | ${Number(e.vvStDev).toFixed(6)} | ${Number(e.vhStDev).toFixed(6)} | ${e.sampleCount}`;
  });
  return (
    `Date       | VV Mean  | VH Mean  | VV StDev | VH StDev | Samples\n` +
    `---------- | -------- | -------- | -------- | -------- | -------\n` +
    rows.join("\n")
  );
}

export async function runJudge(input: JudgeInput): Promise<JudgeOutput> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

  console.log(`[JUDGE] Starting analysis of ${input.curatedImages.length} curated images with ${JUDGE_MODEL}`);

  const imageList = input.curatedImages
    .map(
      (img) =>
        `- [${img.date}] ${img.type.toUpperCase()} (collection: ${img.metadata.collection}${
          img.metadata.cloudCover !== undefined ? `, cloud: ${img.metadata.cloudCover}%` : ""
        })`
    )
    .join("\n");

  const multiSensorNdviTable = formatMultiSensorNdviTable(input.multiSensorNdvi);
  const radarTable = formatRadarTable(input.radarTimeSeries);

  const textPrompt = buildJudgePrompt({
    fieldArea: input.fieldArea,
    curatorContextSummary: input.curatorContextSummary,
    imageList,
    multiSensorNdviTable,
    radarTable,
  });

  // Build multimodal content: text + curated images
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: textPrompt },
  ];

  for (const img of input.curatedImages) {
    parts.push({
      text: `\n--- Image: ${img.date} - ${img.type} ---`,
    });
    parts.push({
      inlineData: {
        mimeType: "image/png",
        data: img.base64.replace(/^data:image\/\w+;base64,/, ""),
      },
    });
  }

  console.log(`[JUDGE] Sending ${input.curatedImages.length} images + prompt (${textPrompt.length} chars) to ${JUDGE_MODEL}`);

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: JUDGE_MODEL });
  const result = await model.generateContent(parts);
  const responseText = result.response.text();

  const usageMetadata = result.response.usageMetadata;
  const tokenUsage: TokenUsage = {
    inputTokens: usageMetadata?.promptTokenCount ?? 0,
    outputTokens: usageMetadata?.candidatesTokenCount ?? 0,
    model: JUDGE_MODEL,
  };

  console.log(`[JUDGE] Response received. Tokens: input=${tokenUsage.inputTokens}, output=${tokenUsage.outputTokens}`);

  // Parse response
  let analysis: Record<string, unknown>;
  try {
    const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
    const jsonStr = jsonMatch ? jsonMatch[1].trim() : responseText.trim();
    analysis = JSON.parse(jsonStr);
  } catch {
    console.warn("[JUDGE] Failed to parse JSON response, returning raw text");
    analysis = {
      summary: responseText,
      cropDetected: false,
      confidence: 0,
      recommendations: [],
      rawResponse: true,
    };
  }

  console.log(`[JUDGE] Analysis complete. Crop detected: ${analysis.cropDetected}, Confidence: ${analysis.confidence}%`);

  return {
    analysis,
    tokenUsage,
  };
}
