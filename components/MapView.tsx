"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import L from "leaflet";
import "leaflet-draw";
import type { FieldPolygon } from "@/lib/types";

interface MapViewProps {
  onPolygonComplete: (polygon: FieldPolygon, bbox: [number, number, number, number]) => void;
  disabled?: boolean;
  effectivePolygon?: FieldPolygon | null;
}

export default function MapView({ onPolygonComplete, disabled, effectivePolygon }: MapViewProps) {
  const mapRef = useRef<L.Map | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const drawControlRef = useRef<L.Control.Draw | null>(null);
  const drawnItemsRef = useRef<L.FeatureGroup>(new L.FeatureGroup());
  const effectiveLayerRef = useRef<L.GeoJSON | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hasPolygon, setHasPolygon] = useState(false);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    // Initialize map centered on Brazil (agriculture focus)
    const map = L.map(mapContainerRef.current, {
      center: [-15.78, -47.93],
      zoom: 5,
      zoomControl: true,
    });

    // OpenStreetMap tile layer
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    // Add satellite layer option
    const satellite = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "&copy; Esri",
        maxZoom: 18,
      }
    );

    const baseMaps = {
      "Street Map": L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19,
      }).addTo(map),
      "Satellite": satellite,
    };

    // IBGE WMS overlays - Brazilian state and municipality boundaries
    const ibgeWmsBase = "https://geoservicos.ibge.gov.br/geoserver/wms";

    const statesLayer = L.tileLayer.wms(ibgeWmsBase, {
      layers: "CCAR:BC250_Unidade_Federacao_A",
      format: "image/png",
      transparent: true,
      styles: "",
      attribution: "&copy; IBGE",
    } as L.WMSOptions).addTo(map); // States visible by default

    const municipalitiesLayer = L.tileLayer.wms(ibgeWmsBase, {
      layers: "CCAR:BC250_Municipio_A",
      format: "image/png",
      transparent: true,
      styles: "",
      attribution: "&copy; IBGE",
    } as L.WMSOptions); // Municipalities off by default (too dense at low zoom)

    const overlayMaps = {
      "Estados (UF)": statesLayer,
      "Municípios": municipalitiesLayer,
    };

    L.control.layers(baseMaps, overlayMaps, { collapsed: true }).addTo(map);

    // Add drawn items layer
    map.addLayer(drawnItemsRef.current);

    // Initialize draw control
    const drawControl = new L.Control.Draw({
      position: "topright",
      draw: {
        polygon: {
          allowIntersection: false,
          showArea: true,
          shapeOptions: {
            color: "#22c55e",
            weight: 2,
            fillOpacity: 0.15,
          },
        },
        polyline: false,
        circle: false,
        rectangle: false,
        circlemarker: false,
        marker: false,
      },
      edit: {
        featureGroup: drawnItemsRef.current,
        remove: true,
      },
    });

    map.addControl(drawControl);
    drawControlRef.current = drawControl;

    // Handle polygon creation
    map.on(L.Draw.Event.CREATED, (event: L.LeafletEvent) => {
      const layer = (event as L.DrawEvents.Created).layer;
      drawnItemsRef.current.clearLayers();
      drawnItemsRef.current.addLayer(layer);
      setHasPolygon(true);
    });

    // Handle polygon deletion
    map.on(L.Draw.Event.DELETED, () => {
      if (drawnItemsRef.current.getLayers().length === 0) {
        setHasPolygon(false);
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Disable draw controls when disabled
  useEffect(() => {
    if (!mapRef.current || !drawControlRef.current) return;
    if (disabled) {
      mapRef.current.removeControl(drawControlRef.current);
    } else {
      mapRef.current.addControl(drawControlRef.current);
    }
  }, [disabled]);

  // Render effective polygon overlay when available
  useEffect(() => {
    if (!mapRef.current) return;

    // Remove previous effective polygon layer
    if (effectiveLayerRef.current) {
      mapRef.current.removeLayer(effectiveLayerRef.current);
      effectiveLayerRef.current = null;
    }

    if (effectivePolygon) {
      const geoJsonData: GeoJSON.Feature = {
        type: "Feature",
        properties: { name: "Talhao Efetivo" },
        geometry: effectivePolygon,
      };

      effectiveLayerRef.current = L.geoJSON(geoJsonData, {
        style: {
          color: "#f59e0b",
          weight: 2,
          dashArray: "8 4",
          fillOpacity: 0.2,
          fillColor: "#f59e0b",
        },
      }).addTo(mapRef.current);
    }
  }, [effectivePolygon]);

  const handleSearch = useCallback(async () => {
    if (!searchQuery.trim() || !mapRef.current) return;
    setSearching(true);

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchQuery)}&limit=1`
      );
      const results = await response.json();

      if (results.length > 0) {
        const { lat, lon, boundingbox } = results[0];
        mapRef.current.flyTo([parseFloat(lat), parseFloat(lon)], 14, {
          duration: 1.5,
        });

        // If bounding box available, fit to it
        if (boundingbox) {
          const bounds = L.latLngBounds(
            [parseFloat(boundingbox[0]), parseFloat(boundingbox[2])],
            [parseFloat(boundingbox[1]), parseFloat(boundingbox[3])]
          );
          mapRef.current.flyToBounds(bounds, { maxZoom: 15, duration: 1.5 });
        }
      }
    } catch (error) {
      console.error("Search failed:", error);
    } finally {
      setSearching(false);
    }
  }, [searchQuery]);

  const handleFinishDrawing = useCallback(() => {
    const layers = drawnItemsRef.current.getLayers();
    if (layers.length === 0) return;

    const layer = layers[0] as L.Polygon;
    const geoJSON = layer.toGeoJSON();
    const polygon = geoJSON.geometry as FieldPolygon;

    // Calculate bounding box
    const bounds = layer.getBounds();
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];

    onPolygonComplete(polygon, bbox);
  }, [onPolygonComplete]);

  return (
    <div className="relative w-full h-full">
      {/* Search bar */}
      <div className="absolute top-4 left-14 z-[1000] flex gap-2">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSearch()}
          placeholder="Search location..."
          className="px-4 py-2 w-80 rounded-lg bg-white text-gray-900 shadow-lg border-0 outline-none focus:ring-2 focus:ring-green-500 text-sm"
          disabled={disabled}
        />
        <button
          onClick={handleSearch}
          disabled={searching || disabled}
          className="px-4 py-2 bg-white text-gray-700 rounded-lg shadow-lg hover:bg-gray-50 text-sm font-medium disabled:opacity-50"
        >
          {searching ? "..." : "Search"}
        </button>
      </div>

      {/* Finish Drawing button */}
      {hasPolygon && !disabled && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-[1000]">
          <button
            onClick={handleFinishDrawing}
            className="px-8 py-3 bg-green-600 text-white rounded-xl shadow-xl hover:bg-green-700 transition-colors text-base font-semibold flex items-center gap-2"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
            </svg>
            Finish Drawing - Search Images
          </button>
        </div>
      )}

      {/* Map container */}
      <div ref={mapContainerRef} className="w-full h-full" />
    </div>
  );
}
