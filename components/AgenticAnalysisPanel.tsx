"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type {
  FieldPolygon,
  ImageDate,
  CuratorModelId,
  CurationReport,
  AgenticCostReport,
  NdviTimeSeriesEntry,
  RadarTimeSeriesEntry,
  MultiSensorNdviEntry,
} from "@/lib/types";
import { CURATOR_MODEL_OPTIONS } from "@/lib/pricing";

interface AgenticAnalysisPanelProps {
  polygon: FieldPolygon;
  bbox: [number, number, number, number];
  fieldArea: number;
  availableDates: ImageDate[];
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
    landsatNdvi?: NdviTimeSeriesEntry[];
    multiSensorNdvi?: MultiSensorNdviEntry[];
  };
}

interface ProgressData {
  phase: string;
  current?: number;
  total?: number;
  message: string;
}

export default function AgenticAnalysisPanel({
  polygon,
  bbox,
  fieldArea,
  availableDates,
  onClose,
}: AgenticAnalysisPanelProps) {
  const [curatorModel, setCuratorModel] = useState<CuratorModelId>("gemini-2.5-flash-lite");
  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [curationReport, setCurationReport] = useState<CurationReport | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [costReport, setCostReport] = useState<AgenticCostReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [showCuration, setShowCuration] = useState(false);
  const [showTimeSeries, setShowTimeSeries] = useState(false);
  const [showCostReport, setShowCostReport] = useState(false);
  const hasRun = useRef(false);

  const runAgenticAnalysis = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setError(null);
    setProgress({ phase: "starting", message: "Initializing agentic pipeline..." });
    setCurationReport(null);
    setAnalysis(null);
    setCostReport(null);

    try {
      const response = await fetch("/api/agentic-analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          polygon,
          bbox,
          fieldArea,
          availableDates,
          curatorModel,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "Request failed" }));
        throw new Error(err.error || `HTTP ${response.status}`);
      }

      // Read SSE stream
      const reader = response.body?.getReader();
      if (!reader) throw new Error("No response stream");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Parse SSE events from buffer
        const lines = buffer.split("\n");
        buffer = "";

        let currentEvent = "";
        let currentData = "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
          } else if (line.startsWith("data: ")) {
            currentData = line.slice(6).trim();
          } else if (line === "" && currentEvent && currentData) {
            // End of event
            try {
              const data = JSON.parse(currentData);
              handleSSEEvent(currentEvent, data);
            } catch {
              // skip malformed events
            }
            currentEvent = "";
            currentData = "";
          } else if (line !== "") {
            // Incomplete event, push back to buffer
            buffer += line + "\n";
          }
        }

        // If we have an incomplete event, keep it in the buffer
        if (currentEvent || currentData) {
          if (currentEvent) buffer += `event: ${currentEvent}\n`;
          if (currentData) buffer += `data: ${currentData}\n`;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Agentic analysis failed");
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }, [polygon, bbox, fieldArea, availableDates, curatorModel, running]);

  const handleSSEEvent = useCallback((event: string, data: unknown) => {
    const d = data as Record<string, unknown>;
    switch (event) {
      case "progress":
        setProgress(d as ProgressData);
        break;
      case "curation":
        setCurationReport(d.report as CurationReport);
        break;
      case "result": {
        const result = d as {
          analysis: AnalysisResult;
          curationReport: CurationReport;
          costReport: AgenticCostReport;
        };
        setAnalysis(result.analysis);
        if (result.curationReport) setCurationReport(result.curationReport);
        setCostReport(result.costReport);
        break;
      }
      case "error":
        setError((d as { message: string }).message);
        break;
    }
  }, []);

  // Auto-start on mount
  useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;
    runAgenticAnalysis();
  }, [runAgenticAnalysis]);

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
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <span className="bg-gradient-to-r from-amber-400 to-orange-500 bg-clip-text text-transparent">
                Agentic Analysis
              </span>
              <span className="text-xs bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full">
                2 Agents
              </span>
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Curator ({CURATOR_MODEL_OPTIONS.find((m) => m.id === curatorModel)?.label}) + Judge (Gemini 3 Flash) | {availableDates.length} dates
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
          {/* Model selector - only visible before analysis starts */}
          {!running && !analysis && !error && (
            <div className="mb-4 bg-slate-700/50 rounded-lg p-4">
              <label className="text-sm font-medium text-slate-300 block mb-2">
                Curator Model
              </label>
              <select
                value={curatorModel}
                onChange={(e) => setCuratorModel(e.target.value as CuratorModelId)}
                className="w-full bg-slate-800 border border-slate-600 text-white rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-amber-500 focus:border-transparent"
              >
                {CURATOR_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 mt-1">
                Flash-Lite is 5-7x cheaper and sufficient for data quality assessment.
              </p>
            </div>
          )}

          {/* Progress */}
          {running && progress && (
            <div className="flex flex-col items-center justify-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-amber-500 mb-4" />

              {/* Progress bar for fetching phase */}
              {progress.phase === "fetching" && progress.total && (
                <div className="w-full max-w-sm mb-3">
                  <div className="h-2 bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-500 rounded-full transition-all duration-300"
                      style={{ width: `${((progress.current || 0) / progress.total) * 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-500 mt-1 text-center">
                    {progress.current}/{progress.total} images
                  </p>
                </div>
              )}

              <p className="text-slate-300 text-sm font-medium">{progress.message}</p>

              {/* Phase indicator */}
              <div className="flex items-center gap-3 mt-4">
                {["fetching", "timeseries", "curator", "judge"].map((phase) => {
                  const isActive = progress.phase === phase;
                  const isPast =
                    ["fetching", "timeseries", "curator", "judge"].indexOf(progress.phase) >
                    ["fetching", "timeseries", "curator", "judge"].indexOf(phase);
                  return (
                    <div
                      key={phase}
                      className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-full ${
                        isActive
                          ? "bg-amber-500/20 text-amber-300"
                          : isPast
                          ? "bg-green-500/20 text-green-400"
                          : "bg-slate-700 text-slate-500"
                      }`}
                    >
                      {isPast && (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      )}
                      {isActive && (
                        <div className="h-2 w-2 bg-amber-400 rounded-full animate-pulse" />
                      )}
                      {phase === "fetching" ? "Fetch" : phase === "timeseries" ? "Stats" : phase === "curator" ? "Curator" : "Judge"}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-4">
              <p className="text-red-400 text-sm font-medium">Analysis Failed</p>
              <p className="text-red-300 text-xs mt-1">{error}</p>
              <button
                onClick={() => {
                  hasRun.current = false;
                  setError(null);
                  runAgenticAnalysis();
                }}
                className="mt-3 px-4 py-2 bg-red-500/20 text-red-300 rounded-lg text-xs hover:bg-red-500/30 transition"
              >
                Retry
              </button>
            </div>
          )}

          {/* Results */}
          {analysis && !running && (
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

              {/* Key findings grid */}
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
                  <p className="text-lg font-bold text-blue-400">{analysis.cropStage || "N/A"}</p>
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

              {/* Curation Report (collapsible) */}
              {curationReport && (
                <div className="border-t border-slate-700 pt-4">
                  <button
                    onClick={() => setShowCuration(!showCuration)}
                    className="text-sm text-amber-400 hover:text-amber-300 flex items-center gap-2 transition"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className={`h-4 w-4 transition-transform ${showCuration ? "rotate-90" : ""}`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                    Curation Report ({curationReport.selectedImages}/{curationReport.totalImages} images selected)
                  </button>

                  {showCuration && (
                    <div className="mt-4 space-y-3">
                      <div className="bg-amber-900/20 border border-amber-700/30 rounded-lg p-3">
                        <p className="text-sm text-slate-300">{curationReport.contextSummary}</p>
                        {curationReport.timeSeriesCleaningSummary && (
                          <p className="text-xs text-slate-400 mt-2">{curationReport.timeSeriesCleaningSummary}</p>
                        )}
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-slate-400 border-b border-slate-700">
                              <th className="text-left py-1 pr-2">Date</th>
                              <th className="text-left py-1 px-2">Type</th>
                              <th className="text-center py-1 px-2">Score</th>
                              <th className="text-center py-1 px-2">Status</th>
                              <th className="text-left py-1 pl-2">Reason</th>
                            </tr>
                          </thead>
                          <tbody>
                            {curationReport.scores.map((s, i) => (
                              <tr key={i} className="border-b border-slate-800 text-slate-300">
                                <td className="py-1 pr-2 whitespace-nowrap">{s.date}</td>
                                <td className="py-1 px-2 font-mono">{s.type}</td>
                                <td className="text-center py-1 px-2">
                                  <span
                                    className={`font-mono ${
                                      s.score >= 70 ? "text-green-400" : s.score >= 40 ? "text-yellow-400" : "text-red-400"
                                    }`}
                                  >
                                    {s.score}
                                  </span>
                                </td>
                                <td className="text-center py-1 px-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-xs ${
                                      s.included ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"
                                    }`}
                                  >
                                    {s.included ? "OK" : "OUT"}
                                  </span>
                                </td>
                                <td className="py-1 pl-2 text-slate-500 text-xs">{s.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Time Series Data (collapsible) */}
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
                      {multiSensorData.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-green-400 uppercase mb-2">
                            Multi-Sensor NDVI Timeline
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
                                {multiSensorData.map((entry, i) => (
                                  <tr key={i} className="border-b border-slate-800 text-slate-300">
                                    <td className="py-1 pr-2 whitespace-nowrap">{entry.dateFrom.split("T")[0]}</td>
                                    <td className={`py-1 px-2 font-semibold ${
                                      entry.source === "S2" ? "text-blue-400" : entry.source === "Landsat" ? "text-cyan-400" : "text-purple-400"
                                    }`}>{entry.source}</td>
                                    <td className="text-center py-1 px-2 text-slate-500">{entry.resolution}</td>
                                    <td className={`text-center py-1 px-2 font-mono ${
                                      entry.confidence >= 90 ? "text-green-400" : "text-yellow-400"
                                    }`}>{entry.confidence}%</td>
                                    <td className="text-right py-1 px-2 font-mono">
                                      <span className={entry.mean > 0.5 ? "text-green-400" : entry.mean > 0.2 ? "text-yellow-400" : "text-red-400"}>
                                        {entry.mean.toFixed(3)}
                                      </span>
                                    </td>
                                    <td className="text-right py-1 px-2 font-mono text-slate-500">{entry.min.toFixed(3)}</td>
                                    <td className="text-right py-1 px-2 font-mono text-slate-500">{entry.max.toFixed(3)}</td>
                                    <td className="text-right py-1 pl-2 text-slate-500">{entry.sampleCount}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {radarData.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-orange-400 uppercase mb-2">
                            Radar Backscatter Time Series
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

              {/* Cost Report (collapsible) */}
              {costReport && (
                <div className="border-t border-slate-700 pt-4">
                  <button
                    onClick={() => setShowCostReport(!showCostReport)}
                    className="text-sm text-slate-400 hover:text-white flex items-center gap-2 transition"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className={`h-4 w-4 transition-transform ${showCostReport ? "rotate-90" : ""}`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                    Cost Report (${costReport.totalCost.toFixed(4)} total)
                  </button>

                  {showCostReport && (
                    <div className="mt-4 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        {/* Curator cost */}
                        <div className="bg-slate-700/50 rounded-lg p-3">
                          <h4 className="text-xs font-semibold text-amber-400 uppercase mb-2">
                            Curator ({costReport.curator.modelLabel})
                          </h4>
                          <div className="space-y-1 text-xs">
                            <div className="flex justify-between text-slate-300">
                              <span>Input tokens:</span>
                              <span className="font-mono">{costReport.curator.inputTokens.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-slate-300">
                              <span>Output tokens:</span>
                              <span className="font-mono">{costReport.curator.outputTokens.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-white font-semibold border-t border-slate-600 pt-1 mt-1">
                              <span>Cost:</span>
                              <span className="font-mono">${costReport.curator.totalCost.toFixed(6)}</span>
                            </div>
                          </div>
                        </div>

                        {/* Judge cost */}
                        <div className="bg-slate-700/50 rounded-lg p-3">
                          <h4 className="text-xs font-semibold text-purple-400 uppercase mb-2">
                            Judge ({costReport.judge.modelLabel})
                          </h4>
                          <div className="space-y-1 text-xs">
                            <div className="flex justify-between text-slate-300">
                              <span>Input tokens:</span>
                              <span className="font-mono">{costReport.judge.inputTokens.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-slate-300">
                              <span>Output tokens:</span>
                              <span className="font-mono">{costReport.judge.outputTokens.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-white font-semibold border-t border-slate-600 pt-1 mt-1">
                              <span>Cost:</span>
                              <span className="font-mono">${costReport.judge.totalCost.toFixed(6)}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Total */}
                      <div className="bg-slate-700/50 rounded-lg p-3">
                        <div className="flex justify-between text-sm font-semibold text-white">
                          <span>Total Cost:</span>
                          <span className="font-mono text-green-400">${costReport.totalCost.toFixed(6)}</span>
                        </div>
                        <div className="flex justify-between text-xs text-slate-400 mt-1">
                          <span>Total tokens: {costReport.totalInputTokens.toLocaleString()} in / {costReport.totalOutputTokens.toLocaleString()} out</span>
                          <span>{(costReport.durations.totalMs / 1000).toFixed(1)}s total</span>
                        </div>
                        <div className="flex gap-2 text-xs text-slate-500 mt-1">
                          <span>Fetch: {(costReport.durations.fetchMs / 1000).toFixed(1)}s</span>
                          <span>Stats: {(costReport.durations.timeseriesMs / 1000).toFixed(1)}s</span>
                          <span>Curator: {(costReport.durations.curatorMs / 1000).toFixed(1)}s</span>
                          <span>Judge: {(costReport.durations.judgeMs / 1000).toFixed(1)}s</span>
                        </div>
                      </div>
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
