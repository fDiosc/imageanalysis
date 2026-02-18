"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type {
  FieldPolygon,
  FieldCorrectionResult,
  FieldCorrectionStats,
  GeminiQaResult,
  SamDebugInfo,
  CorrectionStatus,
} from "@/lib/types";

interface FieldCorrectionPanelProps {
  polygon: FieldPolygon;
  bbox: [number, number, number, number];
  fieldArea: number;
  onClose: () => void;
  onCorrectionComplete: (effectivePolygon: FieldPolygon | null) => void;
}

interface ProgressData {
  phase: string;
  message: string;
  debug?: SamDebugInfo;
}

const STATUS_LABELS: Record<CorrectionStatus, { label: string; color: string }> = {
  ok: { label: "OK", color: "bg-green-500/20 text-green-400 border-green-500/30" },
  needs_review: { label: "Revisao Necessaria", color: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30" },
  original_ok: { label: "Original OK", color: "bg-blue-500/20 text-blue-400 border-blue-500/30" },
  error: { label: "Erro", color: "bg-red-500/20 text-red-400 border-red-500/30" },
};

const PHASES = ["variance", "sam", "gemini_qa"] as const;
const PHASE_LABELS: Record<string, string> = {
  variance: "Variancia NDVI",
  sam: "SAM 2 (Local)",
  gemini_qa: "Gemini QA",
};

export default function FieldCorrectionPanel({
  polygon,
  bbox,
  fieldArea,
  onClose,
  onCorrectionComplete,
}: FieldCorrectionPanelProps) {
  const [cvThreshold, setCvThreshold] = useState(0.15);
  const [forceFullPipeline, setForceFullPipeline] = useState(true);
  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [result, setResult] = useState<FieldCorrectionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [showQaDetails, setShowQaDetails] = useState(false);
  const [showSamDetails, setShowSamDetails] = useState(false);
  const [samDebug, setSamDebug] = useState<SamDebugInfo | null>(null);
  const hasRun = useRef(false);

  const runCorrection = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setError(null);
    setProgress({ phase: "starting", message: "Inicializando pipeline de correcao..." });
    setResult(null);
    setSamDebug(null);

    try {
      const response = await fetch("/api/field-correction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          polygon,
          bbox,
          fieldArea,
          cvThreshold,
          forceFullPipeline,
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
            try {
              const data = JSON.parse(currentData);
              handleSSEEvent(currentEvent, data);
            } catch {
              // skip malformed events
            }
            currentEvent = "";
            currentData = "";
          } else if (line !== "") {
            buffer += line + "\n";
          }
        }

        if (currentEvent || currentData) {
          if (currentEvent) buffer += `event: ${currentEvent}\n`;
          if (currentData) buffer += `data: ${currentData}\n`;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Correcao falhou");
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }, [polygon, bbox, fieldArea, cvThreshold, forceFullPipeline, running]);

  const handleSSEEvent = useCallback((event: string, data: unknown) => {
    switch (event) {
      case "progress": {
        const progressData = data as unknown as ProgressData;
        setProgress(progressData);
        // Capture SAM debug info when it arrives via progress event
        if (progressData.debug && progressData.phase === "sam") {
          setSamDebug(progressData.debug);
        }
        break;
      }
      case "result": {
        const resultData = data as unknown as FieldCorrectionResult;
        setResult(resultData);
        // Also capture SAM debug from the result if present
        if (resultData.samDebug) {
          setSamDebug(resultData.samDebug);
        }
        break;
      }
      case "error":
        setError((data as unknown as { message: string }).message);
        break;
    }
  }, []);

  // Do NOT auto-start -- let user configure options first
  void hasRun; // keep ref for retry logic

  const handleAccept = useCallback(() => {
    if (result?.effectivePolygon) {
      onCorrectionComplete(result.effectivePolygon);
    }
    onClose();
  }, [result, onCorrectionComplete, onClose]);

  const handleReject = useCallback(() => {
    onCorrectionComplete(null);
    onClose();
  }, [onCorrectionComplete, onClose]);

  const handleRetry = useCallback(() => {
    hasRun.current = false;
    setError(null);
    setResult(null);
    runCorrection();
  }, [runCorrection]);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-slate-800 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 border-b border-slate-700 flex items-center justify-between flex-shrink-0">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <span className="bg-gradient-to-r from-amber-400 to-orange-500 bg-clip-text text-transparent">
                Correcao de Talhao
              </span>
              <span className="text-xs bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full">
                3 Engines
              </span>
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Variancia NDVI + SAM 2 (Local) + Gemini QA | CV={cvThreshold}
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
          {/* Configuration - visible before analysis starts */}
          {!running && !result && !error && (
            <div className="space-y-4">
              {/* Pipeline mode toggle */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forceFullPipeline}
                    onChange={(e) => setForceFullPipeline(e.target.checked)}
                    className="w-4 h-4 accent-amber-500 rounded"
                  />
                  <div>
                    <span className="text-sm font-medium text-white">Pipeline Completo</span>
                    <span className="text-xs text-amber-400 ml-2">(Recomendado)</span>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Executa todas as 3 etapas: Variancia NDVI + SAM 2 (Local) + Gemini QA.
                      Sem isso, a variancia pode parar cedo se a cobertura parecer alta.
                    </p>
                  </div>
                </label>
              </div>

              {/* CV Threshold slider */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <label className="text-sm font-medium text-slate-300 block mb-2">
                  Threshold CV (Coeficiente de Variacao)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min="0.10"
                    max="0.25"
                    step="0.01"
                    value={cvThreshold}
                    onChange={(e) => setCvThreshold(parseFloat(e.target.value))}
                    className="flex-1 accent-amber-500"
                  />
                  <span className="text-sm font-mono text-amber-400 w-12 text-right">
                    {cvThreshold.toFixed(2)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  0.12-0.15: conservador (mais area como lavoura) | 0.18-0.22: agressivo (corta mais areas ambiguas)
                </p>
              </div>

              {/* Run button */}
              <button
                onClick={runCorrection}
                className="w-full px-6 py-3 bg-amber-600 text-white rounded-xl font-semibold hover:bg-amber-700 transition text-sm flex items-center justify-center gap-2"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" />
                </svg>
                Executar Correcao {forceFullPipeline ? "(Pipeline Completo)" : "(Somente Variancia)"}
              </button>
            </div>
          )}

          {/* Progress */}
          {running && progress && (
            <div className="flex flex-col items-center justify-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-amber-500 mb-4" />

              <p className="text-slate-300 text-sm font-medium text-center max-w-md">
                {progress.message}
              </p>

              {/* Phase indicator */}
              <div className="flex items-center gap-3 mt-4">
                {PHASES.map((phase) => {
                  const isActive = progress.phase === phase;
                  const isPast = PHASES.indexOf(progress.phase as typeof PHASES[number]) > PHASES.indexOf(phase);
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
                      {PHASE_LABELS[phase]}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-4">
              <p className="text-red-400 text-sm font-medium">Correcao Falhou</p>
              <p className="text-red-300 text-xs mt-1">{error}</p>
              <div className="flex gap-2 mt-3">
                <button
                  onClick={handleRetry}
                  className="px-4 py-2 bg-red-500/20 text-red-300 rounded-lg text-xs hover:bg-red-500/30 transition"
                >
                  Tentar Novamente
                </button>
                <button
                  onClick={onClose}
                  className="px-4 py-2 bg-slate-700 text-slate-300 rounded-lg text-xs hover:bg-slate-600 transition"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}

          {/* Results */}
          {result && !running && (
            <div className="space-y-5">
              {/* Status badge */}
              <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border ${STATUS_LABELS[result.status].color}`}>
                <span className="text-sm font-semibold">{STATUS_LABELS[result.status].label}</span>
              </div>

              {/* Message */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-white mb-2">Resultado</h3>
                <p className="text-sm text-slate-300 leading-relaxed">{result.message}</p>
              </div>

              {/* Statistics */}
              {result.stats && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Area Original</h4>
                    <p className="text-lg font-bold text-white">{result.stats.originalAreaHa.toFixed(2)} ha</p>
                  </div>
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Area Efetiva</h4>
                    <p className="text-lg font-bold text-amber-400">
                      {result.stats.effectiveAreaHa.toFixed(2)} ha
                    </p>
                  </div>
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Cobertura</h4>
                    <div className="flex items-center gap-2">
                      <p className="text-lg font-bold text-green-400">
                        {result.stats.coveragePct.toFixed(0)}%
                      </p>
                      <div className="flex-1 h-2 bg-slate-600 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-green-500 rounded-full"
                          style={{ width: `${Math.min(100, result.stats.coveragePct)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="bg-slate-700/50 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-slate-400 uppercase mb-1">Area Removida</h4>
                    <p className="text-lg font-bold text-red-400">
                      {result.stats.removedAreaHa.toFixed(2)} ha
                    </p>
                  </div>
                </div>
              )}

              {/* Stages used */}
              <div className="bg-slate-700/50 rounded-lg p-4">
                <h4 className="text-xs font-semibold text-slate-400 uppercase mb-2">Etapas Utilizadas</h4>
                <div className="flex items-center gap-2">
                  {result.stagesUsed.map((stage, i) => (
                    <div key={stage} className="flex items-center gap-2">
                      {i > 0 && (
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-slate-500" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                        </svg>
                      )}
                      <span className={`text-xs px-2 py-1 rounded-full ${
                        stage === "variance"
                          ? "bg-blue-500/20 text-blue-400"
                          : stage === "sam"
                          ? "bg-purple-500/20 text-purple-400"
                          : "bg-amber-500/20 text-amber-400"
                      }`}>
                        {PHASE_LABELS[stage] || stage}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* SAM 2 Details (collapsible) */}
              {samDebug && (
                <div className="border-t border-slate-700 pt-4">
                  <button
                    onClick={() => setShowSamDetails(!showSamDetails)}
                    className="text-sm text-purple-400 hover:text-purple-300 flex items-center gap-2 transition"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className={`h-4 w-4 transition-transform ${showSamDetails ? "rotate-90" : ""}`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                    SAM 2 Details
                  </button>

                  {showSamDetails && (
                    <SamDetails debug={samDebug} varianceCoverage={result.varianceResult?.stats?.coveragePct} />
                  )}
                </div>
              )}

              {/* Gemini QA Details (collapsible) */}
              {result.geminiQaResult && (
                <div className="border-t border-slate-700 pt-4">
                  <button
                    onClick={() => setShowQaDetails(!showQaDetails)}
                    className="text-sm text-amber-400 hover:text-amber-300 flex items-center gap-2 transition"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className={`h-4 w-4 transition-transform ${showQaDetails ? "rotate-90" : ""}`}
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" />
                    </svg>
                    Gemini Vision QA Details
                  </button>

                  {showQaDetails && (
                    <QaDetails qa={result.geminiQaResult} />
                  )}
                </div>
              )}

              {/* Action buttons */}
              <div className="flex gap-3 pt-4 border-t border-slate-700">
                {result.effectivePolygon && (
                  <button
                    onClick={handleAccept}
                    className="flex-1 px-4 py-3 bg-green-600 text-white rounded-xl font-semibold hover:bg-green-700 transition text-sm"
                  >
                    Aceitar Correcao
                  </button>
                )}
                <button
                  onClick={handleReject}
                  className="flex-1 px-4 py-3 bg-slate-700 text-slate-300 rounded-xl font-semibold hover:bg-slate-600 transition text-sm"
                >
                  Rejeitar / Manter Original
                </button>
                <button
                  onClick={() => {
                    setResult(null);
                    setError(null);
                  }}
                  className="px-4 py-3 bg-slate-700 text-amber-400 rounded-xl font-semibold hover:bg-slate-600 transition text-sm"
                >
                  Reconfigurar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Sub-component: Gemini QA Details
// ============================================================

function QaDetails({ qa }: { qa: GeminiQaResult }) {
  return (
    <div className="mt-3 bg-slate-700/30 rounded-lg p-4 space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Aprovado</h5>
          <p className={`text-sm font-bold ${qa.approved ? "text-green-400" : "text-red-400"}`}>
            {qa.approved ? "Sim" : "Nao"}
          </p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Confianca</h5>
          <p className="text-sm font-bold text-amber-400">{(qa.confidence * 100).toFixed(0)}%</p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Acao Sugerida</h5>
          <p className={`text-sm font-bold ${
            qa.suggestedAction === "accept"
              ? "text-green-400"
              : qa.suggestedAction === "reject"
              ? "text-red-400"
              : "text-yellow-400"
          }`}>
            {qa.suggestedAction === "accept" ? "Aceitar" : qa.suggestedAction === "reject" ? "Rejeitar" : "Revisao Manual"}
          </p>
        </div>
      </div>
      <div>
        <h5 className="text-xs text-slate-500 uppercase mb-1">Raciocinio</h5>
        <p className="text-sm text-slate-300">{qa.reasoning}</p>
      </div>
    </div>
  );
}

// ============================================================
// Sub-component: SAM 2 Details
// ============================================================

function SamDetails({ debug, varianceCoverage }: { debug: SamDebugInfo; varianceCoverage?: number }) {
  const scoreColor =
    debug.score >= 0.8 ? "text-green-400" :
    debug.score >= 0.5 ? "text-yellow-400" :
    "text-red-400";

  return (
    <div className="mt-3 bg-slate-700/30 rounded-lg p-4 space-y-3">
      {/* Main metrics */}
      <div className="grid grid-cols-3 gap-3">
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Score SAM 2</h5>
          <p className={`text-sm font-bold ${scoreColor}`}>
            {debug.score.toFixed(3)}
          </p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Mascara SAM</h5>
          <p className="text-sm font-bold text-purple-400">
            {debug.maskCoveragePct.toFixed(1)}%
          </p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Inferencia</h5>
          <p className="text-sm font-bold text-slate-300">
            {(debug.inferenceMs / 1000).toFixed(1)}s
          </p>
        </div>
      </div>

      {/* Prompt points */}
      <div className="grid grid-cols-3 gap-3">
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Pontos FG</h5>
          <p className="text-sm font-bold text-green-400">{debug.promptPointsFg}</p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Pontos BG</h5>
          <p className="text-sm font-bold text-red-400">{debug.promptPointsBg}</p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Total Pontos</h5>
          <p className="text-sm font-bold text-slate-300">{debug.promptPointsTotal}</p>
        </div>
      </div>

      {/* Image resolution comparison */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <h5 className="text-xs text-slate-500 uppercase">Variancia (res.)</h5>
          <p className="text-sm font-bold text-slate-300">
            {debug.imageWidth} x {debug.imageHeight} px
          </p>
        </div>
        <div>
          <h5 className="text-xs text-slate-500 uppercase">SAM 2 (res.)</h5>
          <p className="text-sm font-bold text-purple-400">
            {debug.samImageWidth} x {debug.samImageHeight} px
          </p>
        </div>
      </div>

      {/* Coverage comparison bar */}
      {varianceCoverage !== undefined && (
        <div>
          <h5 className="text-xs text-slate-500 uppercase mb-2">Comparacao de Cobertura</h5>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-xs text-blue-400 w-20">Variancia</span>
              <div className="flex-1 h-3 bg-slate-600 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-500 rounded-full"
                  style={{ width: `${Math.min(100, varianceCoverage)}%` }}
                />
              </div>
              <span className="text-xs text-blue-400 w-12 text-right">
                {varianceCoverage.toFixed(0)}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-purple-400 w-20">SAM 2</span>
              <div className="flex-1 h-3 bg-slate-600 rounded-full overflow-hidden">
                <div
                  className="h-full bg-purple-500 rounded-full"
                  style={{ width: `${Math.min(100, debug.maskCoveragePct)}%` }}
                />
              </div>
              <span className="text-xs text-purple-400 w-12 text-right">
                {debug.maskCoveragePct.toFixed(0)}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Mask pixel detail */}
      <div className="text-xs text-slate-500">
        Pixels cropland: {debug.maskPixelsCropland.toLocaleString()} / {debug.maskPixelsTotal.toLocaleString()}
      </div>
    </div>
  );
}
