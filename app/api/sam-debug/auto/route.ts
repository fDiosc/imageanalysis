// ============================================================
// Auto Segment + Classify Route
// Pipeline: SAM 2 auto-segment -> Heuristic classify -> Gemini validate
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

// ============================================================
// Types
// ============================================================

type LandUseClass =
  | "field_crop"
  | "water"
  | "wetland"
  | "native_vegetation"
  | "construction"
  | "other";

interface SamMask {
  id: number;
  mask: boolean[];
  bbox: number[];
  area: number;
  score: number;
  stability_score: number;
  mean_rgb: [number, number, number];
}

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

// ============================================================
// Heuristic Classification
// ============================================================

function classifyByColor(meanRgb: [number, number, number]): LandUseClass {
  const [r, g, b] = meanRgb;
  const brightness = (r + g + b) / 3;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const saturation = maxC === 0 ? 0 : ((maxC - minC) / maxC) * 100;

  // Construction: high brightness, low saturation (gray/white buildings, roads)
  if (brightness > 150 && saturation < 30) {
    return "construction";
  }

  // Water: blue-dominant, dark
  if (b > r && b > g && brightness < 100) {
    return "water";
  }

  // Wetland: green + blue mix, dark
  if (g > r && b > r * 0.8 && brightness < 80 && brightness > 30) {
    return "wetland";
  }

  // Native vegetation: dense dark green
  if (g > r && g > b && brightness < 60) {
    return "native_vegetation";
  }

  // Field crop: green-dominant, brighter than native vegetation
  if (g > r && g > b && brightness >= 60) {
    return "field_crop";
  }

  // If green is still dominant with moderate brightness
  if (g >= r * 0.9 && g > b * 0.9 && brightness > 40 && brightness < 140) {
    return "field_crop";
  }

  return "other";
}

// ============================================================
// Gemini Validation
// ============================================================

interface GeminiValidation {
  id: number;
  agree: boolean;
  suggested_class?: LandUseClass;
  confidence: number;
  reason?: string;
}

async function validateWithGemini(
  apiKey: string,
  segments: { id: number; heuristicClass: LandUseClass; meanRgb: [number, number, number]; areaPct: number }[],
  imageBase64: string
): Promise<GeminiValidation[]> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

  const segmentDescriptions = segments
    .map(
      (s) =>
        `${s.id}. Classified as: ${s.heuristicClass}, RGB(${s.meanRgb.map((v) => Math.round(v)).join(", ")}), area: ${s.areaPct.toFixed(1)}%`
    )
    .join("\n");

  const prompt = `You are validating automated land-use classifications of satellite image segments.
For each numbered segment, I provide: the heuristic classification and mean RGB values.
Look at the image and for each segment, respond whether you AGREE or DISAGREE with the classification, and if you disagree, provide the correct class.

Available classes: field_crop, water, wetland, native_vegetation, construction, other

Segments:
${segmentDescriptions}

Return ONLY valid JSON (no markdown, no code fences):
{ "validations": [
  { "id": 1, "agree": true, "confidence": 0.9 },
  { "id": 2, "agree": false, "suggested_class": "wetland", "confidence": 0.8, "reason": "Dark green-blue tones suggest wetland rather than native vegetation" }
]}`;

  try {
    const result = await model.generateContent([
      {
        inlineData: {
          mimeType: "image/png",
          data: imageBase64,
        },
      },
      { text: prompt },
    ]);

    const text = result.response.text();
    console.log("[AutoSeg] Gemini raw response:", text.substring(0, 500));

    // Parse JSON - handle potential markdown code fences
    let jsonStr = text;
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) jsonStr = fenceMatch[1];
    jsonStr = jsonStr.trim();

    const parsed = JSON.parse(jsonStr);
    return parsed.validations as GeminiValidation[];
  } catch (err) {
    console.error("[AutoSeg] Gemini validation failed:", err);
    // Return neutral validations on error
    return segments.map((s) => ({
      id: s.id,
      agree: true,
      confidence: 0.5,
      reason: "Gemini validation failed - using heuristic only",
    }));
  }
}

// ============================================================
// Route Handler
// ============================================================

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { image } = body;

  if (!image) {
    return NextResponse.json({ error: "image (base64) is required" }, { status: 400 });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    return NextResponse.json({ error: "GEMINI_API_KEY not configured" }, { status: 500 });
  }

  const serverUrl = process.env.SAM2_SERVER_URL || "http://localhost:8000";

  try {
    // --- Step 1: SAM 2 auto-segment ---
    console.log("[AutoSeg] Step 1: Calling SAM 2 /segment-all...");
    const samRes = await fetch(`${serverUrl}/segment-all`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image,
        points_per_side: 16,
        min_mask_region_area: 500,
        max_masks: 20,
      }),
      // No timeout — let SAM 2 run as long as needed on CPU
    });

    if (!samRes.ok) {
      const errText = await samRes.text();
      console.error("[AutoSeg] SAM 2 error:", errText);
      return NextResponse.json(
        { error: `SAM 2 error (${samRes.status}): ${errText}` },
        { status: 502 }
      );
    }

    const samData = await samRes.json();
    const masks: SamMask[] = samData.masks;
    const totalPixels = samData.width * samData.height;

    console.log(`[AutoSeg] SAM 2 returned ${masks.length} masks in ${samData.inference_time_ms.toFixed(0)}ms`);

    if (masks.length === 0) {
      return NextResponse.json({
        segments: [],
        samInferenceMs: samData.inference_time_ms,
      });
    }

    // --- Step 2: Heuristic classification ---
    console.log("[AutoSeg] Step 2: Heuristic classification...");
    const heuristicSegments = masks.map((m) => ({
      id: m.id,
      heuristicClass: classifyByColor(m.mean_rgb as [number, number, number]),
      meanRgb: m.mean_rgb as [number, number, number],
      areaPct: (m.area / totalPixels) * 100,
    }));

    for (const s of heuristicSegments) {
      console.log(`  Mask ${s.id}: ${s.heuristicClass} (RGB: ${s.meanRgb.map((v) => Math.round(v)).join(",")}, area: ${s.areaPct.toFixed(1)}%)`);
    }

    // --- Step 3: Gemini validation (1 call) ---
    console.log("[AutoSeg] Step 3: Gemini validation...");
    const geminiValidations = await validateWithGemini(geminiKey, heuristicSegments, image);

    // --- Step 4: Merge results ---
    console.log("[AutoSeg] Step 4: Merging results...");
    const segments: ClassifiedSegment[] = masks.map((m) => {
      const heuristic = heuristicSegments.find((h) => h.id === m.id)!;
      const gemini = geminiValidations.find((g) => g.id === m.id);

      const geminiAgrees = gemini?.agree ?? true;
      const geminiSuggestedClass = gemini?.suggested_class as LandUseClass | undefined;
      const finalClass = geminiAgrees ? heuristic.heuristicClass : (geminiSuggestedClass || heuristic.heuristicClass);

      return {
        id: m.id,
        mask: m.mask,
        bbox: m.bbox as [number, number, number, number],
        area: m.area,
        areaPct: heuristic.areaPct,
        samScore: m.score,
        meanRgb: m.mean_rgb as [number, number, number],
        heuristicClass: heuristic.heuristicClass,
        geminiAgrees,
        geminiSuggestedClass,
        geminiConfidence: gemini?.confidence ?? 0.5,
        geminiReason: gemini?.reason,
        finalClass,
        userAgreed: null,
      };
    });

    console.log(`[AutoSeg] Done! Returning ${segments.length} classified segments.`);

    return NextResponse.json({
      segments,
      width: samData.width,
      height: samData.height,
      samInferenceMs: samData.inference_time_ms,
    });
  } catch (error) {
    console.error("[AutoSeg] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Auto segmentation failed" },
      { status: 500 }
    );
  }
}
