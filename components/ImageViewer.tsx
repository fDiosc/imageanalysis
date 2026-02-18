"use client";

import { useEffect, useState, useCallback } from "react";
import type { FieldPolygon, ImageType, ProcessedImage } from "@/lib/types";
import { cropImageToPolygon, geoToPixel } from "@/lib/crop-image";

interface ImageViewerProps {
  selectedDates: string[];
  polygon: FieldPolygon;
  bbox: [number, number, number, number];
  onAnalyze: (images: ProcessedImage[]) => void;
  onAgenticAnalyze?: () => void;
  onBack: () => void;
}

const IMAGE_TYPES: { key: ImageType; label: string; color: string; sensor: string }[] = [
  { key: "truecolor", label: "S2 Color", color: "text-blue-400", sensor: "S2" },
  { key: "ndvi", label: "S2 NDVI", color: "text-green-400", sensor: "S2" },
  { key: "radar", label: "Radar", color: "text-orange-400", sensor: "S1" },
  { key: "landsat-ndvi", label: "Landsat NDVI", color: "text-cyan-400", sensor: "Landsat" },
  { key: "s3-ndvi", label: "S3 NDVI", color: "text-purple-400", sensor: "S3" },
];

const IMG_SIZE = 512;

export default function ImageViewer({
  selectedDates,
  polygon,
  bbox,
  onAnalyze,
  onAgenticAnalyze,
  onBack,
}: ImageViewerProps) {
  const [images, setImages] = useState<Map<string, ProcessedImage>>(new Map());
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [cropEnabled, setCropEnabled] = useState(true);
  const [croppedImages, setCroppedImages] = useState<Map<string, string>>(new Map());

  // Compute polygon pixels for cropping
  const getPolygonPixels = useCallback((): [number, number][] => {
    const ring = polygon.coordinates[0];
    return ring.map(([lon, lat]) => geoToPixel(lon, lat, bbox, IMG_SIZE, IMG_SIZE));
  }, [polygon, bbox]);

  // Fetch a single image
  const fetchImage = useCallback(
    async (date: string, imageType: ImageType) => {
      const key = `${date}-${imageType}`;
      setLoading((prev) => new Set(prev).add(key));
      setErrors((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });

      try {
        // For the date, set a 1-day window
        const dateFrom = `${date}T00:00:00Z`;
        const dateTo = `${date}T23:59:59Z`;

        const response = await fetch("/api/process/image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bbox,
            dateFrom,
            dateTo,
            imageType,
            width: IMG_SIZE,
            height: IMG_SIZE,
          }),
        });

        if (!response.ok) {
          const err = await response.json().catch(() => ({ error: "Failed to fetch image" }));
          throw new Error(err.error || `HTTP ${response.status}`);
        }

        const blob = await response.blob();
        const imageUrl = URL.createObjectURL(blob);

        const collectionMap: Record<string, string> = {
          truecolor: "sentinel-2-l2a",
          ndvi: "sentinel-2-l2a",
          radar: "sentinel-1-grd",
          "s3-truecolor": "sentinel-3-olci",
          "s3-ndvi": "sentinel-3-olci",
          "landsat-truecolor": "landsat-ot-l1",
          "landsat-ndvi": "landsat-ot-l1",
        };

        const processed: ProcessedImage = {
          date,
          type: imageType,
          imageUrl,
          metadata: {
            collection: collectionMap[imageType] || "sentinel-2-l2a",
            bbox,
          },
        };

        setImages((prev) => new Map(prev).set(key, processed));
      } catch (error) {
        console.error(`Failed to fetch ${key}:`, error);
        setErrors((prev) =>
          new Map(prev).set(key, error instanceof Error ? error.message : "Unknown error")
        );
      } finally {
        setLoading((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [bbox]
  );

  // Fetch all images on mount
  useEffect(() => {
    for (const date of selectedDates) {
      for (const type of IMAGE_TYPES) {
        fetchImage(date, type.key);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Crop images when crop is enabled and images change
  useEffect(() => {
    if (!cropEnabled) {
      setCroppedImages(new Map());
      return;
    }

    const polygonPixels = getPolygonPixels();

    const cropAll = async () => {
      const newCropped = new Map<string, string>();
      for (const [key, img] of Array.from(images.entries())) {
        try {
          // Convert blob URL to data URL for canvas
          const response = await fetch(img.imageUrl);
          const blob = await response.blob();
          const reader = new FileReader();
          const dataUrl = await new Promise<string>((resolve) => {
            reader.onload = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          });

          const cropped = await cropImageToPolygon(dataUrl, polygonPixels, IMG_SIZE, IMG_SIZE);
          newCropped.set(key, cropped);
        } catch (err) {
          console.error(`Crop failed for ${key}:`, err);
        }
      }
      setCroppedImages(newCropped);
    };

    cropAll();
  }, [images, cropEnabled, getPolygonPixels]);

  // Handle analyze click
  const handleAnalyze = useCallback(async () => {
    const processedImages: ProcessedImage[] = Array.from(images.values());
    onAnalyze(processedImages);
  }, [images, onAnalyze]);

  const isLoading = loading.size > 0;
  const totalExpected = selectedDates.length * IMAGE_TYPES.length;
  const totalLoaded = images.size;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-slate-700 flex-shrink-0">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={onBack}
            className="text-slate-400 hover:text-white text-sm flex items-center gap-1"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
            </svg>
            Back
          </button>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={cropEnabled}
                onChange={(e) => setCropEnabled(e.target.checked)}
                className="rounded"
              />
              Crop to field
            </label>
          </div>
        </div>
        <h2 className="text-lg font-semibold text-white">Satellite Images</h2>
        {isLoading && (
          <div className="mt-2">
            <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-green-500 rounded-full transition-all duration-300"
                style={{ width: `${(totalLoaded / totalExpected) * 100}%` }}
              />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Loading {totalLoaded}/{totalExpected} images...
            </p>
          </div>
        )}
      </div>

      {/* Image grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {/* Column headers */}
        <div className="grid gap-2 mb-3 sticky top-0 bg-slate-900 py-2 z-10" style={{ gridTemplateColumns: `60px repeat(${IMAGE_TYPES.length}, 1fr)` }}>
          <div className="text-xs text-slate-500 font-medium">Date</div>
          {IMAGE_TYPES.map((t) => (
            <div key={t.key} className={`text-xs font-medium ${t.color} text-center`}>
              {t.label}
            </div>
          ))}
        </div>

        {/* Image rows */}
        {selectedDates.map((date) => (
          <div key={date} className="grid gap-2 mb-4" style={{ gridTemplateColumns: `60px repeat(${IMAGE_TYPES.length}, 1fr)` }}>
            <div className="flex items-center">
              <span className="text-xs text-slate-300 font-medium">
                {new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            </div>
            {IMAGE_TYPES.map((type) => {
              const key = `${date}-${type.key}`;
              const isImgLoading = loading.has(key);
              const error = errors.get(key);
              const img = images.get(key);
              const croppedSrc = croppedImages.get(key);
              const displaySrc = cropEnabled && croppedSrc ? croppedSrc : img?.imageUrl;

              return (
                <div
                  key={key}
                  className="aspect-square bg-slate-800 rounded-lg overflow-hidden border border-slate-700 relative"
                >
                  {isImgLoading && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="animate-spin rounded-full h-6 w-6 border-t-2 border-green-500" />
                    </div>
                  )}
                  {error && (
                    <div className="absolute inset-0 flex items-center justify-center p-2">
                      <p className="text-xs text-red-400 text-center">{error}</p>
                    </div>
                  )}
                  {displaySrc && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={displaySrc}
                      alt={`${type.label} - ${date}`}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Analyze buttons */}
      <div className="p-4 border-t border-slate-700 flex-shrink-0 space-y-2">
        <button
          onClick={handleAnalyze}
          disabled={isLoading || images.size === 0}
          className="w-full py-3 bg-purple-600 text-white rounded-lg font-semibold hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
            <path d="M10 2a8 8 0 100 16 8 8 0 000-16zm0 14a6 6 0 110-12 6 6 0 010 12zm-1-5a1 1 0 112 0v2a1 1 0 11-2 0v-2zm0-4a1 1 0 112 0 1 1 0 01-2 0z" />
          </svg>
          Analyze with AI ({images.size} selected images)
        </button>
        {onAgenticAnalyze && (
          <button
            onClick={onAgenticAnalyze}
            className="w-full py-3 bg-gradient-to-r from-amber-600 to-orange-600 text-white rounded-lg font-semibold hover:from-amber-700 hover:to-orange-700 transition-all flex items-center justify-center gap-2"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
            </svg>
            Agentic Analyze (All dates)
          </button>
        )}
      </div>
    </div>
  );
}
