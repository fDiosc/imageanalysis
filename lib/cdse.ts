const TOKEN_URL =
  "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token";
const CATALOG_URL =
  "https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search";
const PROCESS_URL =
  "https://sh.dataspace.copernicus.eu/api/v1/process";
const STATISTICS_URL =
  "https://sh.dataspace.copernicus.eu/api/v1/statistics";

// In-memory token cache
let cachedToken: string | null = null;
let tokenExpiry: number = 0;

/**
 * Get a valid CDSE access token, refreshing if expired.
 */
export async function getCdseToken(): Promise<string> {
  const now = Date.now();

  // Return cached token if still valid (with 60s buffer)
  if (cachedToken && tokenExpiry > now + 60_000) {
    return cachedToken;
  }

  const clientId = process.env.CDSE_CLIENT_ID;
  const clientSecret = process.env.CDSE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("CDSE_CLIENT_ID and CDSE_CLIENT_SECRET must be set in .env.local");
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`CDSE token request failed (${response.status}): ${text}`);
  }

  const data = await response.json();
  cachedToken = data.access_token;

  // Parse JWT expiry from token (exp claim is in seconds)
  try {
    const payload = JSON.parse(
      Buffer.from(data.access_token.split(".")[1], "base64").toString()
    );
    tokenExpiry = payload.exp * 1000;
  } catch {
    // Fallback: assume 10 minutes
    tokenExpiry = now + 10 * 60 * 1000;
  }

  return cachedToken!;
}

/**
 * Search the CDSE Catalog for available images.
 */
export async function searchCatalog(params: {
  collections: string[];
  polygon: GeoJSON.Polygon;
  dateFrom: string;
  dateTo: string;
  limit?: number;
  filter?: string;
}) {
  const token = await getCdseToken();

  const body: Record<string, unknown> = {
    collections: params.collections,
    datetime: `${params.dateFrom}/${params.dateTo}`,
    intersects: params.polygon,
    limit: params.limit ?? 50,
    fields: {
      include: [
        "properties.datetime",
        "properties.eo:cloud_cover",
      ],
    },
  };

  if (params.filter) {
    body.filter = params.filter;
  }

  const response = await fetch(CATALOG_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Catalog search failed (${response.status}): ${text}`);
  }

  return response.json();
}

/**
 * Fetch a processed image from the CDSE Process API.
 */
export async function processImage(params: {
  bbox: [number, number, number, number];
  dateFrom: string;
  dateTo: string;
  evalscript: string;
  dataCollection: string;
  width?: number;
  height?: number;
  format?: string;
}): Promise<ArrayBuffer> {
  const token = await getCdseToken();

  const body = {
    input: {
      bounds: {
        bbox: params.bbox,
        properties: {
          crs: "http://www.opengis.net/def/crs/EPSG/0/4326",
        },
      },
      data: [
        {
          dataFilter: {
            timeRange: {
              from: params.dateFrom,
              to: params.dateTo,
            },
            // Add maxCloudCoverage for optical collections
            ...(params.dataCollection.includes("sentinel-2") ||
              params.dataCollection.includes("sentinel-3") ||
              params.dataCollection.includes("landsat")
              ? { maxCloudCoverage: 100 }
              : {}),
          },
          type: params.dataCollection,
        },
      ],
    },
    output: {
      width: params.width ?? 512,
      height: params.height ?? 512,
      responses: [
        {
          identifier: "default",
          format: {
            type: params.format ?? "image/png",
          },
        },
      ],
    },
    evalscript: params.evalscript,
  };

  const response = await fetch(PROCESS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      Accept: params.format ?? "image/png",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Process API failed (${response.status}): ${text}`);
  }

  return response.arrayBuffer();
}

/**
 * Fetch a multi-temporal processed result from the CDSE Process API.
 * Uses mosaicking: "ORBIT" so the evalscript receives all scenes as an array,
 * enabling per-pixel temporal statistics (e.g. CV-based cropland mask).
 */
export async function processMultiTemporal(params: {
  bbox: [number, number, number, number];
  dateFrom: string;
  dateTo: string;
  evalscript: string;
  dataCollection: string;
  width: number;
  height: number;
  maxCloudCoverage?: number;
  format?: string;
}): Promise<ArrayBuffer> {
  const token = await getCdseToken();

  const body = {
    input: {
      bounds: {
        bbox: params.bbox,
        properties: {
          crs: "http://www.opengis.net/def/crs/EPSG/0/4326",
        },
      },
      data: [
        {
          dataFilter: {
            timeRange: {
              from: params.dateFrom,
              to: params.dateTo,
            },
            ...(params.maxCloudCoverage !== undefined
              ? { maxCloudCoverage: params.maxCloudCoverage }
              : {}),
          },
          type: params.dataCollection,
          mosaicking: "ORBIT",
        },
      ],
    },
    output: {
      width: params.width,
      height: params.height,
      responses: [
        {
          identifier: "default",
          format: {
            type: params.format ?? "image/png",
          },
        },
      ],
    },
    evalscript: params.evalscript,
  };

  const response = await fetch(PROCESS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      Accept: params.format ?? "image/png",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000), // 120s timeout for multi-temporal
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Multi-temporal Process API failed (${response.status}): ${text}`);
  }

  return response.arrayBuffer();
}

/**
 * Fetch statistical time series from the CDSE Statistical API.
 * Returns aggregated stats (min, max, mean, stDev, sampleCount) per time interval.
 */
export async function getStatistics(params: {
  polygon: GeoJSON.Polygon;
  dateFrom: string;
  dateTo: string;
  evalscript: string;
  dataCollection: string;
  aggregationInterval: string; // e.g. "P5D" for 5 days, "P1M" for monthly
  resolution?: number;
}): Promise<Record<string, unknown>> {
  const token = await getCdseToken();

  const body = {
    input: {
      bounds: {
        geometry: params.polygon,
        properties: {
          crs: "http://www.opengis.net/def/crs/EPSG/0/4326",
        },
      },
      data: [
        {
          type: params.dataCollection,
          dataFilter: {
            // Use leastCC mosaicking for optical collections
            ...(params.dataCollection.includes("sentinel-2") ||
              params.dataCollection.includes("sentinel-3") ||
              params.dataCollection.includes("landsat")
              ? { mosaickingOrder: "leastCC" }
              : {}),
          },
        },
      ],
    },
    aggregation: {
      timeRange: {
        from: params.dateFrom,
        to: params.dateTo,
      },
      aggregationInterval: {
        of: params.aggregationInterval,
      },
      evalscript: params.evalscript,
      resx: params.resolution ?? 0.001,
      resy: params.resolution ?? 0.001,
    },
    calculations: {
      default: {
        statistics: {
          default: {
            percentiles: {
              k: [25, 50, 75],
            },
          },
        },
      },
    },
  };

  const response = await fetch(STATISTICS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Statistics API failed (${response.status}): ${text}`);
  }

  return response.json();
}
