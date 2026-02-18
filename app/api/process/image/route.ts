import { NextRequest, NextResponse } from "next/server";
import { processImage } from "@/lib/cdse";
import {
  EVALSCRIPT_TRUE_COLOR,
  EVALSCRIPT_NDVI,
  EVALSCRIPT_RADAR,
  EVALSCRIPT_S3_TRUE_COLOR,
  EVALSCRIPT_S3_NDVI,
  EVALSCRIPT_LANDSAT_TRUE_COLOR,
  EVALSCRIPT_LANDSAT_NDVI,
} from "@/lib/evalscripts";
import type { ImageType } from "@/lib/types";

const EVALSCRIPTS: Record<ImageType, { script: string; collection: string }> = {
  truecolor: {
    script: EVALSCRIPT_TRUE_COLOR,
    collection: "sentinel-2-l2a",
  },
  ndvi: {
    script: EVALSCRIPT_NDVI,
    collection: "sentinel-2-l2a",
  },
  radar: {
    script: EVALSCRIPT_RADAR,
    collection: "sentinel-1-grd",
  },
  "s3-truecolor": {
    script: EVALSCRIPT_S3_TRUE_COLOR,
    collection: "sentinel-3-olci",
  },
  "s3-ndvi": {
    script: EVALSCRIPT_S3_NDVI,
    collection: "sentinel-3-olci",
  },
  "landsat-truecolor": {
    script: EVALSCRIPT_LANDSAT_TRUE_COLOR,
    collection: "landsat-ot-l1",
  },
  "landsat-ndvi": {
    script: EVALSCRIPT_LANDSAT_NDVI,
    collection: "landsat-ot-l1",
  },
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { bbox, dateFrom, dateTo, imageType, width, height } = body;

    if (!bbox || !dateFrom || !dateTo || !imageType) {
      return NextResponse.json(
        { error: "bbox, dateFrom, dateTo, and imageType are required" },
        { status: 400 }
      );
    }

    const config = EVALSCRIPTS[imageType as ImageType];
    if (!config) {
      return NextResponse.json(
        { error: `Invalid imageType: ${imageType}. Must be one of: ${Object.keys(EVALSCRIPTS).join(", ")}` },
        { status: 400 }
      );
    }

    const imageBuffer = await processImage({
      bbox: bbox as [number, number, number, number],
      dateFrom,
      dateTo,
      evalscript: config.script,
      dataCollection: config.collection,
      width: width ?? 512,
      height: height ?? 512,
      format: "image/png",
    });

    return new NextResponse(imageBuffer, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch (error) {
    console.error("Process image error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
