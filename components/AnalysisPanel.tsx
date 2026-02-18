"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { ProcessedImage, FieldPolygon, NdviTimeSeriesEntry, RadarTimeSeriesEntry, MultiSensorNdviEntry } from "@/lib/types";

interface AnalysisPanelProps {
  images: ProcessedImage[];
  polygon: FieldPolygon;
  bbox: [number, number, number, number];
  fieldArea: number;
  onClose: () => void;
}

interface AnalysisResult {
  summary: string;
  cropDetected: boolean;
  cropType?: string;
  cropStage?: string;
  plantingDate?: string;
  harvestDate?: string;
  cycleDurationDays?: number;
  peakNdvi?: { value: number; date: string };
  ndviTrend: string;
  radarAnalysis: string;
  temporalEvolution?: string;
  currentStatus?: string;
  confidence: number;
  agronomicValidation?: string;
  recommendations: string[];
  rawResponse?: boolean;
  _timeSeries?: {
    ndvi: NdviTimeSeriesEntry[];
    radar: RadarTimeSeriesEntry[];
    s3Ndvi?: NdviTimeSeriesEntry[];
    landsatNdvi?: NdviTimeSeriesEntry[];
    multiSensorNdvi?: MultiSensorNdviEntry[];
  };
}

export default function AnalysisPanel({
  images,
  polygon,
  bbox,
  fieldArea,
  onClose,
}: AnalysisPanelProps) {
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingStage, setLoadingStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showTimeSeries, setShowTimeSeries] = useState(false);
  const hasRun = useRef(false);

  const runAnalysis = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLoadingStage("Converting images...");

    try {
      // Convert all images to base64
      const imagePayloads = await Promise.all(
        images.map(async (img) => {
          const response = await fetch(img.imageUrl);
          const blob = await response.blob();
          const base64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          });

          return {
            date: img.date,
            type: img.type,
            base64,
            metadata: img.metadata,
          };
        })
      );

      setLoadingStage("Fetching time series statistics + sending to AI...");

      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          images: imagePayloads,
          fieldArea,
          polygon,
          bbox,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "Analysis failed" }));
        throw new Error(err.error || `HTTP ${response.status}`);
      }

      const result = await response.json();
      setAnalysis(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed");
    } finally {
      setLoading(false);
      setLoadingStage("");
    }
  }, [images, polygon, bbox, fieldArea]);

  useEffect(() => {
    // Guard against React StrictMode double-firing in dev
    if (hasRun.current) return;
    hasRun.current = true;
    runAnalysis();
  }, [runAnalysis]);

  const ndviData = analysis?._timeSeries?.ndvi || [];
  const radarData = analysis?._timeSeries?.radar || [];
  const landsatNdviData = analysis?._timeSeries?.landsatNdvi || [];
  const multiSensorData = analysis?._timeSeries?.multiSensorNdvi || [];

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-slate-800 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 border-b border-slate-700 flex items-center justify-between flex-shrink-0">
          <div>
            <h2 className="text-xl font-bold text-white">AI Crop Analysis</h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Gemini 3 Flash | {images.length} images + multi-sensor time series (S2+S1+S3+Landsat)
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-700 transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading && (
            <div className="flex flex-col items-center justify-center py-16">
              <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500 mb-4" />
              <p className="text-slate-300 text-sm">{loadingStage || "Analyzing..."}</p>
              <p className="text-slate-500 text-xs mt-1">
                Fetching multi-sensor statistics (S2+S1+S3+Landsat) from Oct 1 and analyzing with Gemini 3 Flash...
              </p>
              <p className="text-slate-600 text-xs mt-1">This may take 30-60 seconds</p>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-4">
              <p className="text-red-400 text-sm font-medium">Analysis Failed</p>
              <p className="text-red-300 text-xs mt-1">{error}</p>
              <button
                onClick={runAnalysis}
                className="mt-3 px-4 py-2 bg-red-500/20 text-red-300 rounded-lg text-xs hover:bg-red-500/30 transition"
              >
                Retry Analysis
              </button>
            </div>
          )}

          {analysis && !loading && (
            <div className="space-y-5">
              {/* Confidence indicator */}
              <div className="flex items-center gap-3">
                <div className="flex-1 h-2 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      analysis.confidence >= 70
                        ? "bg-green-500"
                        : analysis.confidence >= 40
                        ? "bg-yellow-500"
                        : "bg-red-500"
                    }`}
                    style={{ width: `${analysis.confidence}%` }}
                  />
                </div>
                <span className="text-sm font-medium text-slate-300">
                  {analysis.confidence}% confidence
                </span>
              </div>

              {/* Summary */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-white mb-2">Summary</h3>
                <p className="text-sm text-slate-300 leading-relaxed">{analysis.summary}</p>
              </div>

              {/* Key findings - expanded grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-700/50 rounded-lg p-4">
                  <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Crop Detected</h4>
                  <p className={`text-lg font-bold ${analysis.cropDetected ? "text-green-400" : "text-red-400"}`}>
                    {analysis.cropDetected ? "Yes" : "No"}
                  </p>
                  {analysis.cropType && (
                    <p className="text-xs text-slate-400 mt-0.5">{analysis.cropType}</p>
                  )}
                </div>
                <div className="bg-slate-700/50 rounded-lg p-4">
                  <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Growth Stage</h4>
                  <p className="text-lg font-bold text-blue-400">
                    {analysis.cropStage || "N/A"}
                  </p>
                </div>
                {analysis.plantingDate && (
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Est. Planting Date</h4>
                    <p className="text-sm font-bold text-emerald-400">{analysis.plantingDate}</p>
                  </div>
                )}
                {analysis.harvestDate && (
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Est. Harvest Date</h4>
                    <p className="text-sm font-bold text-amber-400">{analysis.harvestDate}</p>
                  </div>
                )}
                {analysis.peakNdvi && (
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Peak NDVI</h4>
                    <p className="text-lg font-bold text-green-400">{analysis.peakNdvi.value?.toFixed(3)}</p>
                    <p className="text-xs text-slate-400 mt-0.5">{analysis.peakNdvi.date}</p>
                  </div>
                )}
                {analysis.cycleDurationDays && (
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Cycle Duration</h4>
                    <p className="text-lg font-bold text-cyan-400">{analysis.cycleDurationDays} days</p>
                  </div>
                )}
                {analysis.currentStatus && (
                  <div className="bg-slate-700/50 rounded-lg p-4 col-span-2">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Current Status</h4>
                    <p className="text-sm text-slate-300">{analysis.currentStatus}</p>
                  </div>
                )}
              </div>

              {/* Agronomic Validation */}
              {analysis.agronomicValidation && (
                <div className="bg-emerald-900/20 border border-emerald-700/30 rounded-lg p-4">
                  <h3 className="text-sm font-semibold text-emerald-400 mb-2">Agronomic Validation</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">{analysis.agronomicValidation}</p>
                </div>
              )}

              {/* NDVI Trend */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-green-400 mb-2">NDVI Trend</h3>
                <p className="text-sm text-slate-300 leading-relaxed">{analysis.ndviTrend}</p>
              </div>

              {/* Radar Analysis */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-orange-400 mb-2">Radar Analysis</h3>
                <p className="text-sm text-slate-300 leading-relaxed">{analysis.radarAnalysis}</p>
              </div>

              {/* Temporal Evolution */}
              {analysis.temporalEvolution && (
                <div className="bg-slate-700/50 rounded-lg p-4">
                  <h3 className="text-sm font-semibold text-blue-400 mb-2">Temporal Evolution</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">{analysis.temporalEvolution}</p>
                </div>
              )}

              {/* Recommendations */}
              {analysis.recommendations && analysis.recommendations.length > 0 && (
                <div className="bg-slate-700/50 rounded-lg p-4">
                  <h3 className="text-sm font-semibold text-purple-400 mb-2">Recommendations</h3>
                  <ul className="space-y-2">
                    {analysis.recommendations.map((rec, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm text-slate-300">
                        <span className="text-purple-400 mt-0.5 flex-shrink-0">&#8226;</span>
                        {rec}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Time Series Data Toggle */}
              {(multiSensorData.length > 0 || radarData.length > 0) && (
                <div className="border-t border-slate-700 pt-4">
                  <button
                    onClick={() => setShowTimeSeries(!showTimeSeries)}
                    className="text-sm text-slate-400 hover:text-white flex items-center gap-2 transition"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className={`h-4 w-4 transition-transform ${showTimeSeries ? "rotate-90" : ""}`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                    Raw Time Series Data (
                      {ndviData.length} S2 +
                      {landsatNdviData.length > 0 ? ` ${landsatNdviData.length} Landsat +` : ""}
                      {` ${radarData.length} Radar`}
                    )
                  </button>

                  {showTimeSeries && (
                    <div className="mt-4 space-y-4">
                      {/* Multi-Sensor NDVI Table */}
                      {multiSensorData.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-green-400 uppercase mb-2">
                            Multi-Sensor NDVI Timeline (Unified, Chronological)
                          </h4>
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-slate-400 border-b border-slate-700">
                                  <th className="text-left py-1 pr-2">Date</th>
                                  <th className="text-left py-1 px-2">Source</th>
                                  <th className="text-center py-1 px-2">Res</th>
                                  <th className="text-center py-1 px-2">Conf</th>
                                  <th className="text-right py-1 px-2">Mean</th>
                                  <th className="text-right py-1 px-2">Min</th>
                                  <th className="text-right py-1 px-2">Max</th>
                                  <th className="text-right py-1 pl-2">Samples</th>
                                </tr>
                              </thead>
                              <tbody>
                                {multiSensorData.map((entry, i) => {
                                  const sourceColor =
                                    entry.source === "S2" ? "text-blue-400" :
                                    entry.source === "Landsat" ? "text-cyan-400" :
                                    "text-purple-400";
                                  const confColor =
                                    entry.confidence >= 90 ? "text-green-400" :
                                    entry.confidence >= 70 ? "text-yellow-400" :
                                    "text-orange-400";
                                  return (
                                    <tr key={i} className="border-b border-slate-800 text-slate-300">
                                      <td className="py-1 pr-2 whitespace-nowrap">{entry.dateFrom.split("T")[0]}</td>
                                      <td className={`py-1 px-2 font-semibold ${sourceColor}`}>{entry.source}</td>
                                      <td className="text-center py-1 px-2 text-slate-500">{entry.resolution}</td>
                                      <td className={`text-center py-1 px-2 font-mono ${confColor}`}>{entry.confidence}%</td>
                                      <td className="text-right py-1 px-2 font-mono">
                                        <span className={entry.mean > 0.5 ? "text-green-400" : entry.mean > 0.2 ? "text-yellow-400" : "text-red-400"}>
                                          {entry.mean.toFixed(3)}
                                        </span>
                                      </td>
                                      <td className="text-right py-1 px-2 font-mono text-slate-500">{entry.min.toFixed(3)}</td>
                                      <td className="text-right py-1 px-2 font-mono text-slate-500">{entry.max.toFixed(3)}</td>
                                      <td className="text-right py-1 pl-2 text-slate-500">{entry.sampleCount}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Radar Table */}
                      {radarData.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-orange-400 uppercase mb-2">
                            Radar Backscatter Time Series (Cloud-Independent)
                          </h4>
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-slate-400 border-b border-slate-700">
                                  <th className="text-left py-1 pr-3">Date</th>
                                  <th className="text-right py-1 px-2">VV Mean</th>
                                  <th className="text-right py-1 px-2">VH Mean</th>
                                  <th className="text-right py-1 px-2">VV StDev</th>
                                  <th className="text-right py-1 pl-2">Samples</th>
                                </tr>
                              </thead>
                              <tbody>
                                {radarData.map((entry, i) => (
                                  <tr key={i} className="border-b border-slate-800 text-slate-300">
                                    <td className="py-1 pr-3 whitespace-nowrap">{entry.dateFrom.split("T")[0]}</td>
                                    <td className="text-right py-1 px-2 font-mono">{entry.vvMean.toFixed(6)}</td>
                                    <td className="text-right py-1 px-2 font-mono">{entry.vhMean.toFixed(6)}</td>
                                    <td className="text-right py-1 px-2 font-mono text-slate-500">{entry.vvStDev.toFixed(6)}</td>
                                    <td className="text-right py-1 pl-2 text-slate-500">{entry.sampleCount}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
