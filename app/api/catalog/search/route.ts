import { NextRequest, NextResponse } from "next/server";
import { searchCatalog } from "@/lib/cdse";

interface DateBucket {
  sentinel2: ParsedFeature[];
  sentinel1: ParsedFeature[];
  sentinel3: ParsedFeature[];
  landsat: ParsedFeature[];
}

interface ParsedFeature {
  id: unknown;
  collection: string;
  datetime: unknown;
  cloudCover?: unknown;
  bbox: unknown;
  geometry: unknown;
}

function parseFeatures(response: { features?: Record<string, unknown>[] }, collection: string): ParsedFeature[] {
  return (response.features || []).map((f) => ({
    id: f.id,
    collection,
    datetime: (f.properties as Record<string, unknown>)?.datetime,
    cloudCover: (f.properties as Record<string, unknown>)?.["eo:cloud_cover"],
    bbox: f.bbox,
    geometry: f.geometry,
  }));
}

function emptyBucket(): DateBucket {
  return { sentinel2: [], sentinel1: [], sentinel3: [], landsat: [] };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { polygon, dateFrom, dateTo, maxCloudCover = 30 } = body;

    if (!polygon || !dateFrom || !dateTo) {
      return NextResponse.json(
        { error: "polygon, dateFrom, and dateTo are required" },
        { status: 400 }
      );
    }

    // Search all 4 collections in parallel
    const [s2Response, s1Response, s3Response, landsatResponse] = await Promise.all([
      // Sentinel-2 L2A with cloud cover filter
      searchCatalog({
        collections: ["sentinel-2-l2a"],
        polygon,
        dateFrom,
        dateTo,
        limit: 100,
        filter: `eo:cloud_cover < ${maxCloudCover}`,
      }),
      // Sentinel-1 GRD (no cloud cover filter for radar)
      searchCatalog({
        collections: ["sentinel-1-grd"],
        polygon,
        dateFrom,
        dateTo,
        limit: 100,
      }),
      // Sentinel-3 OLCI (cloud cover filter)
      searchCatalog({
        collections: ["sentinel-3-olci"],
        polygon,
        dateFrom,
        dateTo,
        limit: 100,
      }).catch((err) => {
        console.warn("[CATALOG] Sentinel-3 OLCI search failed:", err.message);
        return { features: [] };
      }),
      // Landsat 8-9 L1
      searchCatalog({
        collections: ["landsat-ot-l1"],
        polygon,
        dateFrom,
        dateTo,
        limit: 100,
      }).catch((err) => {
        console.warn("[CATALOG] Landsat 8-9 search failed:", err.message);
        return { features: [] };
      }),
    ]);

    const s2Features = parseFeatures(s2Response, "sentinel-2-l2a");
    const s1Features = parseFeatures(s1Response, "sentinel-1-grd");
    const s3Features = parseFeatures(s3Response, "sentinel-3-olci");
    const landsatFeatures = parseFeatures(landsatResponse, "landsat-ot-l1");

    // Group by date for easy selection
    const dateMap: Record<string, DateBucket> = {};

    for (const feat of s2Features) {
      const dateKey = (feat.datetime as string).split("T")[0];
      if (!dateMap[dateKey]) dateMap[dateKey] = emptyBucket();
      dateMap[dateKey].sentinel2.push(feat);
    }
    for (const feat of s1Features) {
      const dateKey = (feat.datetime as string).split("T")[0];
      if (!dateMap[dateKey]) dateMap[dateKey] = emptyBucket();
      dateMap[dateKey].sentinel1.push(feat);
    }
    for (const feat of s3Features) {
      const dateKey = (feat.datetime as string).split("T")[0];
      if (!dateMap[dateKey]) dateMap[dateKey] = emptyBucket();
      dateMap[dateKey].sentinel3.push(feat);
    }
    for (const feat of landsatFeatures) {
      const dateKey = (feat.datetime as string).split("T")[0];
      if (!dateMap[dateKey]) dateMap[dateKey] = emptyBucket();
      dateMap[dateKey].landsat.push(feat);
    }

    // Convert to sorted array
    const dates = Object.entries(dateMap)
      .map(([date, data]) => ({
        date,
        sentinel2: data.sentinel2,
        sentinel1: data.sentinel1,
        sentinel3: data.sentinel3,
        landsat: data.landsat,
        bestCloudCover: data.sentinel2.length > 0
          ? Math.min(...data.sentinel2.map((s) => (s.cloudCover as number) ?? 100))
          : undefined,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    return NextResponse.json({
      dates,
      totalS2: s2Features.length,
      totalS1: s1Features.length,
      totalS3: s3Features.length,
      totalLandsat: landsatFeatures.length,
    });
  } catch (error) {
    console.error("Catalog search error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
