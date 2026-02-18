// ============================================================
// SAM 2 Debug API Route
// POST: Proxy segmentation request to local SAM 2 server
// ============================================================
// NOTE: The image is now captured client-side from high-res Esri
// World Imagery tiles, so we no longer need a GET endpoint.

import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { image, point_coords, point_labels } = body;

  if (!image || !point_coords || !point_labels) {
    return NextResponse.json(
      { error: "image, point_coords, and point_labels are required" },
      { status: 400 }
    );
  }

  if (point_coords.length === 0) {
    return NextResponse.json(
      { error: "At least one point is required" },
      { status: 400 }
    );
  }

  const serverUrl = process.env.SAM2_SERVER_URL || "http://localhost:8000";

  try {
    // Health check
    const healthRes = await fetch(`${serverUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!healthRes.ok) {
      return NextResponse.json(
        { error: "SAM 2 server health check failed" },
        { status: 503 }
      );
    }

    // Proxy to SAM 2 server
    const response = await fetch(`${serverUrl}/segment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image,
        point_coords,
        point_labels,
        multimask: true,
      }),
      signal: AbortSignal.timeout(120_000), // 2 min for CPU inference
    });

    if (!response.ok) {
      const text = await response.text();
      return NextResponse.json(
        { error: `SAM 2 server error (${response.status}): ${text}` },
        { status: 502 }
      );
    }

    const result = await response.json();
    return NextResponse.json(result);
  } catch (error) {
    console.error("[SamDebug] SAM 2 request failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "SAM 2 request failed" },
      { status: 502 }
    );
  }
}
