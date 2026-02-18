"use client";

import { useState } from "react";
import type { ImageDate } from "@/lib/types";

interface ImageSelectorProps {
  dates: ImageDate[];
  loading: boolean;
  onSelect: (selectedDates: string[]) => void;
  onBack: () => void;
  onAgenticAnalyze?: () => void;
}

export default function ImageSelector({ dates, loading, onSelect, onBack, onAgenticAnalyze }: ImageSelectorProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const toggleDate = (date: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(date)) {
        next.delete(date);
      } else {
        if (next.size >= 6) return prev; // Max 6 dates
        next.add(date);
      }
      return next;
    });
  };

  const handleLoadImages = () => {
    if (selected.size === 0) return;
    onSelect(Array.from(selected).sort());
  };

  if (loading) {
    return (
      <div className="p-6 flex flex-col items-center justify-center h-full">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-green-500 mb-4" />
        <p className="text-slate-300 text-sm">Searching available satellite images...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-slate-700">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={onBack}
            className="text-slate-400 hover:text-white text-sm flex items-center gap-1"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
            </svg>
            Back to Map
          </button>
          <span className="text-xs text-slate-500">
            {selected.size}/6 selected
          </span>
        </div>
        <h2 className="text-lg font-semibold text-white">Select Image Dates</h2>
        <p className="text-xs text-slate-400 mt-1">
          Found {dates.length} dates with available imagery. Select up to 6 dates to compare.
        </p>
      </div>

      {/* Date list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {dates.length === 0 ? (
          <div className="text-center py-8 text-slate-400">
            <p className="text-sm">No images found for this area.</p>
            <p className="text-xs mt-1">Try adjusting the cloud cover filter or area.</p>
          </div>
        ) : (
          dates.map((dateInfo) => {
            const isSelected = selected.has(dateInfo.date);
            const hasS2 = dateInfo.sentinel2.length > 0;
            const hasS1 = dateInfo.sentinel1.length > 0;
            const hasS3 = dateInfo.sentinel3?.length > 0;
            const hasLandsat = dateInfo.landsat?.length > 0;
            const sensorCount = [hasS2, hasS1, hasS3, hasLandsat].filter(Boolean).length;

            return (
              <button
                key={dateInfo.date}
                onClick={() => toggleDate(dateInfo.date)}
                className={`w-full text-left p-3 rounded-lg border transition-all ${
                  isSelected
                    ? "border-green-500 bg-green-500/10"
                    : "border-slate-700 bg-slate-800/50 hover:border-slate-600"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sm text-white">
                    {new Date(dateInfo.date + "T12:00:00Z").toLocaleDateString("en-US", {
                      weekday: "short",
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">{sensorCount} sensor{sensorCount !== 1 ? "s" : ""}</span>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected ? "border-green-500 bg-green-500" : "border-slate-600"
                    }`}>
                      {isSelected && (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 text-white" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 mt-2">
                  {hasS2 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-blue-500/20 text-blue-300">
                      S2 10m
                      {dateInfo.bestCloudCover !== undefined && (
                        <span className="text-blue-400">
                          {dateInfo.bestCloudCover.toFixed(0)}%
                        </span>
                      )}
                    </span>
                  )}
                  {hasS1 && (
                    <span className="inline-flex items-center px-2 py-0.5 text-xs rounded-full bg-orange-500/20 text-orange-300">
                      S1 Radar
                    </span>
                  )}
                  {hasLandsat && (
                    <span className="inline-flex items-center px-2 py-0.5 text-xs rounded-full bg-cyan-500/20 text-cyan-300">
                      Landsat 30m
                    </span>
                  )}
                  {hasS3 && (
                    <span className="inline-flex items-center px-2 py-0.5 text-xs rounded-full bg-purple-500/20 text-purple-300">
                      S3 300m
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Action buttons */}
      <div className="p-4 border-t border-slate-700 space-y-2">
        <button
          onClick={handleLoadImages}
          disabled={selected.size === 0}
          className="w-full py-3 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Load {selected.size} Image{selected.size !== 1 ? "s" : ""}
        </button>
        {onAgenticAnalyze && dates.length > 0 && (
          <button
            onClick={onAgenticAnalyze}
            className="w-full py-3 bg-gradient-to-r from-amber-600 to-orange-600 text-white rounded-lg font-semibold hover:from-amber-700 hover:to-orange-700 transition-all flex items-center justify-center gap-2"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
            </svg>
            Agentic Analyze (All {dates.length} dates)
          </button>
        )}
      </div>
    </div>
  );
}
