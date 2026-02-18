"use client";

import { useState, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import ImageSelector from "@/components/ImageSelector";
import ImageViewer from "@/components/ImageViewer";
import AnalysisPanel from "@/components/AnalysisPanel";
import AgenticAnalysisPanel from "@/components/AgenticAnalysisPanel";
import FieldCorrectionPanel from "@/components/FieldCorrectionPanel";
import SamDebugTool from "@/components/SamDebugTool";
import type { AppPhase, FieldPolygon, ImageDate, ProcessedImage } from "@/lib/types";
import * as turf from "@turf/turf";

// Leaflet must be loaded client-side only (no SSR)
const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-slate-900">
      <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-green-500" />
    </div>
  ),
});

export default function Home() {
  const [phase, setPhase] = useState<AppPhase>("draw");
  const [polygon, setPolygon] = useState<FieldPolygon | null>(null);
  const [bbox, setBbox] = useState<[number, number, number, number] | null>(null);
  const [availableDates, setAvailableDates] = useState<ImageDate[]>([]);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [analysisImages, setAnalysisImages] = useState<ProcessedImage[] | null>(null);
  const [showAgenticAnalysis, setShowAgenticAnalysis] = useState(false);
  const [showFieldCorrection, setShowFieldCorrection] = useState(false);
  const [showSamDebug, setShowSamDebug] = useState(false);
  const [effectivePolygon, setEffectivePolygon] = useState<FieldPolygon | null>(null);

  // Calculate field area in hectares
  const fieldArea = useMemo(() => {
    if (!polygon) return 0;
    try {
      const feature = turf.polygon(polygon.coordinates);
      return turf.area(feature) / 10000; // m² to hectares
    } catch {
      return 0;
    }
  }, [polygon]);

  // Phase 1 -> Tools: Polygon drawn, show toolbar (no catalog search yet)
  const handlePolygonComplete = useCallback(
    (poly: FieldPolygon, fieldBbox: [number, number, number, number]) => {
      setPolygon(poly);
      setBbox(fieldBbox);
      setPhase("tools");
    },
    []
  );

  // Tools -> Select: User clicks "Comparar Imagens", triggers catalog search
  const handleCompareImages = useCallback(async () => {
    if (!polygon || !bbox) return;
    setPhase("select");
    setCatalogLoading(true);
    setCatalogError(null);

    try {
      const dateTo = new Date().toISOString().split("T")[0] + "T23:59:59Z";
      const dateFrom =
        new Date(Date.now() - 120 * 24 * 60 * 60 * 1000)
          .toISOString()
          .split("T")[0] + "T00:00:00Z";

      const response = await fetch("/api/catalog/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          polygon,
          dateFrom,
          dateTo,
          maxCloudCover: 50,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: "Search failed" }));
        throw new Error(err.error || `HTTP ${response.status}`);
      }

      const data = await response.json();
      setAvailableDates(data.dates || []);
    } catch (error) {
      console.error("Catalog search failed:", error);
      setCatalogError(error instanceof Error ? error.message : "Search failed");
    } finally {
      setCatalogLoading(false);
    }
  }, [polygon, bbox]);

  // Phase 2 -> Phase 3: Dates selected, load images
  const handleDatesSelected = useCallback((dates: string[]) => {
    setSelectedDates(dates);
    setPhase("view");
  }, []);

  // Open analysis panel
  const handleAnalyze = useCallback((images: ProcessedImage[]) => {
    setAnalysisImages(images);
  }, []);

  // Open agentic analysis panel
  const handleAgenticAnalyze = useCallback(() => {
    setShowAgenticAnalysis(true);
  }, []);

  // Open field correction panel
  const handleFieldCorrection = useCallback(() => {
    setShowFieldCorrection(true);
  }, []);

  // Open SAM debug tool
  const handleSamDebug = useCallback(() => {
    setShowSamDebug(true);
  }, []);

  // Handle correction result
  const handleCorrectionComplete = useCallback((correctedPolygon: FieldPolygon | null) => {
    setEffectivePolygon(correctedPolygon);
  }, []);

  // Navigation
  const goBackToDraw = useCallback(() => {
    setPhase("draw");
    setPolygon(null);
    setBbox(null);
    setAvailableDates([]);
    setSelectedDates([]);
    setCatalogError(null);
    setEffectivePolygon(null);
  }, []);

  const goBackToTools = useCallback(() => {
    setPhase("tools");
    setAvailableDates([]);
    setSelectedDates([]);
    setCatalogError(null);
  }, []);

  const goBackToSelect = useCallback(() => {
    setPhase("select");
    setSelectedDates([]);
  }, []);

  // Map is full-width for draw and tools phases, half for sidebar phases
  const mapFullWidth = phase === "draw" || phase === "tools";

  return (
    <div className="h-screen flex">
      {/* Map section - always visible */}
      <div className={`relative transition-all duration-300 ${mapFullWidth ? "w-full" : "w-1/2"}`}>
        <MapView
          onPolygonComplete={handlePolygonComplete}
          disabled={phase !== "draw"}
          effectivePolygon={effectivePolygon}
        />

        {/* Tools toolbar overlay - shown after polygon is drawn */}
        {polygon && phase === "tools" && (
          <div className="absolute top-4 left-4 z-[1000] flex flex-col gap-3">
            {/* Field info card */}
            <div className="bg-slate-800/90 backdrop-blur rounded-lg px-4 py-3 shadow-lg">
              <p className="text-xs text-slate-400">Field Area</p>
              <p className="text-lg font-semibold text-white">{fieldArea.toFixed(2)} ha</p>
              {effectivePolygon && (
                <div className="mt-1 pt-1 border-t border-slate-700">
                  <p className="text-xs text-amber-400">Talhao Efetivo Ativo</p>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="bg-slate-800/90 backdrop-blur rounded-lg shadow-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-700">
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Ferramentas</p>
              </div>
              <div className="p-2 flex flex-col gap-1.5">
                <button
                  onClick={handleCompareImages}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-white hover:bg-slate-700/70 transition text-left"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-blue-400 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z" />
                  </svg>
                  <div>
                    <span className="font-medium">Comparar Imagens</span>
                    <p className="text-xs text-slate-500 mt-0.5">Buscar e comparar imagens de satelite</p>
                  </div>
                </button>
                <button
                  onClick={handleFieldCorrection}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-white hover:bg-slate-700/70 transition text-left"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-amber-400 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
                  </svg>
                  <div>
                    <span className="font-medium">Corrigir Talhao</span>
                    <p className="text-xs text-slate-500 mt-0.5">Variancia NDVI + SAM 2 + Gemini QA</p>
                  </div>
                </button>
                <button
                  onClick={handleSamDebug}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-white hover:bg-slate-700/70 transition text-left"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-purple-400 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM7 9a1 1 0 100-2 1 1 0 000 2zm7-1a1 1 0 11-2 0 1 1 0 012 0zm-.464 5.535a1 1 0 10-1.415-1.414 3 3 0 01-4.242 0 1 1 0 00-1.415 1.414 5 5 0 007.072 0z" clipRule="evenodd" />
                  </svg>
                  <div>
                    <span className="font-medium">SAM 2 Debug</span>
                    <p className="text-xs text-slate-500 mt-0.5">Segmentacao interativa com cliques</p>
                  </div>
                </button>
              </div>
            </div>

            {/* Back button */}
            <button
              onClick={goBackToDraw}
              className="bg-slate-800/90 backdrop-blur rounded-lg px-4 py-2.5 shadow-lg text-sm text-slate-400 hover:text-white hover:bg-slate-700/90 transition flex items-center gap-2"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
              </svg>
              Redesenhar Talhao
            </button>
          </div>
        )}

        {/* Field info overlay for sidebar phases (select/view) */}
        {polygon && (phase === "select" || phase === "view") && (
          <div className="absolute top-4 left-4 z-[1000] bg-slate-800/90 backdrop-blur rounded-lg px-4 py-2 shadow-lg">
            <p className="text-xs text-slate-400">Field Area</p>
            <p className="text-sm font-semibold text-white">{fieldArea.toFixed(2)} ha</p>
            {effectivePolygon && (
              <div className="mt-1 pt-1 border-t border-slate-700">
                <p className="text-xs text-amber-400">Talhao Efetivo Ativo</p>
              </div>
            )}
            <button
              onClick={goBackToTools}
              className="mt-2 px-3 py-1.5 bg-slate-700 text-slate-300 rounded-lg text-xs hover:bg-slate-600 transition w-full font-medium"
            >
              Voltar
            </button>
          </div>
        )}
      </div>

      {/* Side panel - only for select/view phases */}
      {(phase === "select" || phase === "view") && (
        <div className="w-1/2 border-l border-slate-700 bg-slate-900 flex flex-col">
          {phase === "select" && (
            <>
              {catalogError ? (
                <div className="p-6">
                  <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-4">
                    <p className="text-red-400 text-sm font-medium">Search Failed</p>
                    <p className="text-red-300 text-xs mt-1">{catalogError}</p>
                    <button
                      onClick={goBackToTools}
                      className="mt-3 px-4 py-2 bg-slate-700 text-white rounded-lg text-xs hover:bg-slate-600 transition"
                    >
                      Voltar
                    </button>
                  </div>
                </div>
              ) : (
                <ImageSelector
                  dates={availableDates}
                  loading={catalogLoading}
                  onSelect={handleDatesSelected}
                  onBack={goBackToTools}
                  onAgenticAnalyze={handleAgenticAnalyze}
                />
              )}
            </>
          )}

          {phase === "view" && polygon && bbox && (
            <ImageViewer
              selectedDates={selectedDates}
              polygon={polygon}
              bbox={bbox}
              onAnalyze={handleAnalyze}
              onAgenticAnalyze={handleAgenticAnalyze}
              onBack={goBackToSelect}
            />
          )}
        </div>
      )}

      {/* Analysis modal */}
      {analysisImages && polygon && bbox && (
        <AnalysisPanel
          images={analysisImages}
          polygon={polygon}
          bbox={bbox}
          fieldArea={fieldArea}
          onClose={() => setAnalysisImages(null)}
        />
      )}

      {/* Agentic Analysis modal */}
      {showAgenticAnalysis && polygon && bbox && (
        <AgenticAnalysisPanel
          polygon={polygon}
          bbox={bbox}
          fieldArea={fieldArea}
          availableDates={availableDates}
          onClose={() => setShowAgenticAnalysis(false)}
        />
      )}

      {/* Field Correction modal */}
      {showFieldCorrection && polygon && bbox && (
        <FieldCorrectionPanel
          polygon={polygon}
          bbox={bbox}
          fieldArea={fieldArea}
          onClose={() => setShowFieldCorrection(false)}
          onCorrectionComplete={handleCorrectionComplete}
        />
      )}

      {/* SAM 2 Debug Tool modal */}
      {showSamDebug && polygon && bbox && (
        <SamDebugTool
          polygon={polygon}
          bbox={bbox}
          fieldArea={fieldArea}
          onClose={() => setShowSamDebug(false)}
        />
      )}
    </div>
  );
}
