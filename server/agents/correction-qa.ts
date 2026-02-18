/**
 * Correction QA Agent
 * Uses Gemini 3 Flash (multimodal) to validate field correction results.
 * Replaces Claude Vision QA from autocorrecao.md.
 */

import { GoogleGenerativeAI } from "@google/generative-ai";
import { buildCorrectionQaPrompt } from "./correction-qa-prompt";
import type { GeminiQaResult } from "@/lib/types";

const MODEL = "gemini-2.0-flash";

export interface CorrectionQaInput {
  imageBase64: string;
  originalAreaHa: number;
  effectiveAreaHa: number;
  coveragePct: number;
  stagesUsed: string[];
}

export interface CorrectionQaOutput {
  result: GeminiQaResult;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
    model: string;
  };
}

export async function runCorrectionQa(input: CorrectionQaInput): Promise<CorrectionQaOutput> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

  const removedPct = 100 - input.coveragePct;

  console.log(
    `[CORRECTION-QA] Starting validation: ${input.effectiveAreaHa.toFixed(1)} ha effective ` +
    `(${input.coveragePct.toFixed(0)}% of ${input.originalAreaHa.toFixed(1)} ha original)`
  );

  const textPrompt = buildCorrectionQaPrompt({
    originalAreaHa: input.originalAreaHa,
    effectiveAreaHa: input.effectiveAreaHa,
    coveragePct: input.coveragePct,
    removedPct,
    stagesUsed: input.stagesUsed,
  });

  // Build multimodal content: text + satellite image
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: textPrompt },
    {
      inlineData: {
        mimeType: "image/png",
        data: input.imageBase64.replace(/^data:image\/\w+;base64,/, ""),
      },
    },
  ];

  console.log(`[CORRECTION-QA] Sending image + prompt (${textPrompt.length} chars) to ${MODEL}`);

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: MODEL });
  const genResult = await model.generateContent(parts);
  const responseText = genResult.response.text();

  const usageMetadata = genResult.response.usageMetadata;
  const tokenUsage = {
    inputTokens: usageMetadata?.promptTokenCount ?? 0,
    outputTokens: usageMetadata?.candidatesTokenCount ?? 0,
    model: MODEL,
  };

  console.log(
    `[CORRECTION-QA] Response received. Tokens: input=${tokenUsage.inputTokens}, output=${tokenUsage.outputTokens}`
  );

  // Parse JSON response
  let qaResult: GeminiQaResult;
  try {
    const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
    const jsonStr = jsonMatch ? jsonMatch[1].trim() : responseText.trim();
    const parsed = JSON.parse(jsonStr);

    qaResult = {
      approved: Boolean(parsed.approved),
      confidence: Number(parsed.confidence) || 0,
      reasoning: String(parsed.reasoning || ""),
      suggestedAction: (parsed.suggested_action || "manual_review") as GeminiQaResult["suggestedAction"],
    };
  } catch {
    console.warn("[CORRECTION-QA] Failed to parse JSON response, defaulting to manual_review");
    qaResult = {
      approved: false,
      confidence: 0,
      reasoning: responseText.slice(0, 200),
      suggestedAction: "manual_review",
    };
  }

  console.log(
    `[CORRECTION-QA] QA result: approved=${qaResult.approved}, ` +
    `confidence=${(qaResult.confidence * 100).toFixed(0)}%, action=${qaResult.suggestedAction}`
  );

  return {
    result: qaResult,
    tokenUsage,
  };
}
