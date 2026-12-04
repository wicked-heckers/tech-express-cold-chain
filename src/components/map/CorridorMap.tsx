import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  Layers,
  Radio,
  ShieldCheck,
  Truck,
  WifiOff,
  X,
} from 'lucide-react';
import 'mapbox-gl/dist/mapbox-gl.css';
import Map, {
  Layer,
  Marker,
  NavigationControl,
  Popup,
  Source,
  type MapMouseEvent,
} from 'react-map-gl/mapbox';
import { getMapLayers } from '../../api/client';
import type {
  AppMode,
  MapLayersResponse,
  ShipmentStatus,
  ShipmentSummary,
} from '../../api/types';
import {
  BLACKLISTED_POTATO_STORES_GEOJSON,
  CORRIDOR_ROUTES_GEOJSON,
  FOUR_G_DEAD_ZONES_GEOJSON,
  GDP_COLD_ROOMS_GEOJSON,
  IMD_HEAT_CYCLONE_GEOJSON,
  OFFLINE_MAP_STYLE,
  OFFLINE_REGION_OUTLINE_GEOJSON,
  type BlacklistedPotatoStoreProperties,
  type DeadZoneProperties,
  type GdpColdRoomProperties,
  type ImdHazardProperties,
} from '../../data/corridors';
import { cn } from '../../lib/cn';

/** Initial Mapbox GL JS viewport centered on Eastern India biologic corridors. */
export const EASTERN_INDIA_VIEWPORT = {
  longitude: 86.8,
  latitude: 22.8,
  zoom: 5.5,
} as const;

const ONLINE_MAP_STYLE = 'mapbox://styles/mapbox/light-v11';
const PLACEHOLDER_MAPBOX_TOKEN = 'pk.your_mapbox_public_token_here';

/** Toggleable regulatory, telecom, and meteorological map overlay keys. */
export type CorridorLayerKey =
  | 'gdpRooms'
  | 'potatoStores'
  | 'deadZones'
  | 'imdHazards';

type LayerVisibilityState = Record<CorridorLayerKey, boolean>;

const LAYER_TO_POPUP_KIND: Record<CorridorLayerKey, ActivePopup['kind']> = {
  gdpRooms: 'gdpRoom',
  potatoStores: 'potatoStore',
  deadZones: 'deadZone',
  imdHazards: 'imdHazard',
};

type ActivePopup =
  | {
      kind: 'gdpRoom';
      coordinates: [number, number];
      properties: GdpColdRoomProperties;
    }
  | {
      kind: 'potatoStore';
      coordinates: [number, number];
      properties: BlacklistedPotatoStoreProperties;
    }
  | {
      kind: 'deadZone';
      coordinates: [number, number];
      properties: DeadZoneProperties;
    }
  | {
      kind: 'imdHazard';
      coordinates: [number, number];
      properties: ImdHazardProperties;
    };

/** Props for the Eastern India Mapbox corridor and cold-chain telemetry map. */
export interface CorridorMapProps {
  shipments: ShipmentSummary[];
  onSelectShipment: (shipmentId: string) => void;
  mode: AppMode;
  mapboxToken?: string;
  selectedShipmentId?: string;
  compact?: boolean;
  className?: string;
}

interface LayerToggleConfig {
  key: CorridorLayerKey;
  label: string;
  subtitle: string;
  swatchClass: string;
}

const LAYER_TOGGLE_CONFIGS: readonly LayerToggleConfig[] = [
  {
    key: 'gdpRooms',
    label: 'GDP Cold Rooms',
    subtitle: 'Verified 2–8°C CFAs & Hospitals',
    swatchClass: 'bg-emerald-600 border-emerald-700',
  },
  {
    key: 'potatoStores',
    label: 'Blacklisted Potato Stores',
    subtitle: 'Hooghly 2–4°C / 90–95% RH exclusions',
    swatchClass: 'bg-slate-500 border-slate-600',
  },
  {
    key: 'deadZones',
    label: '4G Dead Zones',
    subtitle: 'Odisha 1,789-village flash sync',
    swatchClass: 'bg-amber-500/30 border-amber-600 border-dashed',
  },
  {
    key: 'imdHazards',
    label: 'IMD Heat/Cyclone',
    subtitle: '46.2°C heat belt & NH-16 flood',
    swatchClass: 'bg-red-600/30 border-red-600',
  },
];

const SHIPMENT_STATUS_STYLES: Record<
  ShipmentStatus,
  { bg: string; border: string; badge: string; label: string }
> = {
  SAFE: {
    bg: 'bg-[#059669]',
    border: 'border-emerald-200',
    badge: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    label: 'SAFE',
  },
  WARNING: {
    bg: 'bg-[#D97706]',
    border: 'border-amber-200',
    badge: 'text-amber-800 bg-amber-50 border-amber-200',
    label: 'WARNING',
  },
  LOCKED: {
    bg: 'bg-[#DC2626]',
    border: 'border-red-200',
    badge: 'text-red-700 bg-red-50 border-red-200',
    label: 'LOCKED',
  },
};

const CORRIDOR_BADGES: ReadonlyArray<{
  id: string;
  label: string;
  coordinates: [number, number];
  accentClass: string;
}> = [
  {
    id: 'NH-16',
    label: 'NH-16 · Lane A',
    coordinates: [86.35, 20.85],
    accentClass: 'border-sky-300 text-sky-900 bg-white/90',
  },
  {
    id: 'NH-19',
    label: 'NH-19 · Lane B',
    coordinates: [85.62, 24.42],
    accentClass: 'border-teal-300 text-teal-900 bg-white/90',
  },
  {
    id: 'NH-12-27',
    label: 'NH-12/27 · Lane C',
    coordinates: [89.9, 26.48],
    accentClass: 'border-indigo-300 text-indigo-900 bg-white/90',
  },
];

function isValidMapboxToken(token: string | undefined): token is string {
  if (!token) {
    return false;
  }
  const trimmed = token.trim();
  return trimmed.length > 0 && trimmed !== PLACEHOLDER_MAPBOX_TOKEN;
}

function getPolygonCentroid(ring: number[][]): [number, number] {
  if (ring.length === 0) {
    return [EASTERN_INDIA_VIEWPORT.longitude, EASTERN_INDIA_VIEWPORT.latitude];
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  const rawPoints =
    ring.length > 1 &&
    first !== undefined &&
    last !== undefined &&
    first[0] === last[0] &&
    first[1] === last[1]
      ? ring.slice(0, -1)
      : ring;

  const points = rawPoints.filter(
    (pt) =>
      Array.isArray(pt) &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]),
  );
  if (points.length === 0) {
    return [EASTERN_INDIA_VIEWPORT.longitude, EASTERN_INDIA_VIEWPORT.latitude];
  }

  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of points) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / points.length, sumLat / points.length];
}

function formatTruckTooltip(shipment: ShipmentSummary): string {
  return `${shipment.id} • ${shipment.biologicName} • RTA ${shipment.rtaHours.toFixed(1)}h / RTT ${shipment.rttHours.toFixed(1)}h`;
}

function renderPopupContent(popup: ActivePopup) {
  switch (popup.kind) {
    case 'gdpRoom': {
      const { properties } = popup;
      return (
        <div className="space-y-1.5 text-xs text-slate-800">
          <div className="flex items-center gap-1.5">
            <ShieldCheck
              className="h-4 w-4 text-emerald-600 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-slate-900 leading-tight">
              {properties.name}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 border border-emerald-200 font-semibold">
              {properties.tempRangeC}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 border border-slate-200">
              {properties.facilityType}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 border border-slate-200">
              {properties.corridorId}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600">
            {properties.city} · {properties.backupPower}
          </p>
        </div>
      );
    }

    case 'potatoStore': {
      const { properties } = popup;
      return (
        <div className="space-y-1.5 text-xs text-slate-800">
          <div className="flex items-center gap-1.5">
            <X
              className="h-4 w-4 text-slate-600 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-slate-900 leading-tight">
              {properties.popupTitle}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-700 border border-red-200 font-semibold">
              GDP VIOLATION
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 border border-slate-200">
              {properties.storageProfile}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600">
            {properties.district} — {properties.popupCopy}
          </p>
        </div>
      );
    }

    case 'deadZone': {
      const { properties } = popup;
      return (
        <div className="space-y-1.5 text-xs text-slate-800">
          <div className="flex items-center gap-1.5">
            <WifiOff
              className="h-4 w-4 text-amber-600 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-slate-900 leading-tight">
              {properties.regionName}
            </span>
          </div>
          <div className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 border border-amber-200">
            {properties.state} · Offline Flash Buffer
          </div>
          <p className="text-[11px] leading-relaxed text-slate-700">
            {properties.coverageNote}
          </p>
          <p className="text-[11px] leading-relaxed text-slate-600">
            {properties.telemetryStrategy}
          </p>
        </div>
      );
    }

    case 'imdHazard': {
      const { properties } = popup;
      const isRed = properties.severity === 'RED';
      return (
        <div className="space-y-1.5 text-xs text-slate-800">
          <div className="flex items-center gap-1.5">
            {properties.hazardType === 'heatwave' ? (
              <Flame
                className="h-4 w-4 text-red-600 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <AlertTriangle
                className="h-4 w-4 text-orange-600 shrink-0"
                aria-hidden="true"
              />
            )}
            <span className="font-semibold text-slate-900 leading-tight">
              {properties.name}
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span
              className={cn(
                'rounded px-1.5 py-0.5 font-semibold border',
                isRed
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-orange-50 text-orange-700 border-orange-200',
              )}
            >
              IMD {properties.severity} ALERT
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 border border-slate-200 uppercase">
              {properties.hazardType}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-600">
            {properties.advisory}
          </p>
        </div>
      );
    }
  }
}

/**
 * Interactive Mapbox GL JS Eastern India biologic corridor map with offline
 * GeoJSON Vector fallback, 4 clinical/regulatory overlays, and clickable truck markers.
 */
export function CorridorMap({
  shipments,
  onSelectShipment,
  mode,
  mapboxToken,
  selectedShipmentId,
  compact = false,
  className,
}: CorridorMapProps) {
  const [mapErrored, setMapErrored] = useState(false);
  const [overlaysOpen, setOverlaysOpen] = useState(!compact);
  const [layers, setLayers] = useState<LayerVisibilityState>({
    gdpRooms: true,
    potatoStores: true,
    deadZones: true,
    imdHazards: true,
  });
  const [activePopup, setActivePopup] = useState<ActivePopup | null>(null);
  const [hoveredDeadZone, setHoveredDeadZone] =
    useState<DeadZoneProperties | null>(null);
  const [cursor, setCursor] = useState<'grab' | 'pointer'>('grab');
  const [mapLayers, setMapLayers] = useState<MapLayersResponse>(() => ({
    gdpColdRooms: GDP_COLD_ROOMS_GEOJSON,
    blacklistedPotatoStores: BLACKLISTED_POTATO_STORES_GEOJSON,
    imdHazards: IMD_HEAT_CYCLONE_GEOJSON,
  }));

  useEffect(() => {
    if (mode !== 'LIVE' || import.meta.env.MODE === 'test') {
      setMapLayers({
        gdpColdRooms: GDP_COLD_ROOMS_GEOJSON,
        blacklistedPotatoStores: BLACKLISTED_POTATO_STORES_GEOJSON,
        imdHazards: IMD_HEAT_CYCLONE_GEOJSON,
      });
      return;
    }
    let cancelled = false;
    void getMapLayers()
      .then((nextLayers) => {
        if (!cancelled) {
          setMapLayers(nextLayers);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const resolvedToken =
    mapboxToken !== undefined ? mapboxToken : import.meta.env.VITE_MAPBOX_TOKEN;
  const tokenValid = isValidMapboxToken(resolvedToken);

  useEffect(() => {
    setMapErrored(false);
  }, [mode, resolvedToken]);

  const useOfflineStyle = mode === 'REPLAY' || !tokenValid || mapErrored;

  const interactiveLayerIds = useMemo(() => {
    const ids: string[] = [];
    if (layers.deadZones) {
      ids.push('dead-zones-fill');
    }
    if (layers.imdHazards) {
      ids.push('imd-hazards-fill');
    }
    return ids;
  }, [layers.deadZones, layers.imdHazards]);

  const toggleLayer = useCallback(
    (key: CorridorLayerKey) => {
      const nextEnabled = !layers[key];
      setLayers((prev) => ({ ...prev, [key]: nextEnabled }));
      if (!nextEnabled) {
        const popupKindToClear = LAYER_TO_POPUP_KIND[key];
        setActivePopup((currentPopup) =>
          currentPopup?.kind === popupKindToClear ? null : currentPopup,
        );
        if (key === 'deadZones') {
          setHoveredDeadZone(null);
        }
      }
    },
    [layers],
  );

  const handleMapClick = useCallback((event: MapMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature) {
      setActivePopup(null);
      return;
    }

    const layerId = feature.layer?.id;
    const clickCoords: [number, number] = [event.lngLat.lng, event.lngLat.lat];

    if (layerId === 'dead-zones-fill' && feature.properties) {
      setActivePopup({
        kind: 'deadZone',
        coordinates: clickCoords,
        properties: feature.properties as unknown as DeadZoneProperties,
      });
      return;
    }

    if (layerId === 'imd-hazards-fill' && feature.properties) {
      setActivePopup({
        kind: 'imdHazard',
        coordinates: clickCoords,
        properties: feature.properties as unknown as ImdHazardProperties,
      });
    }
  }, []);

  const handleMapMouseMove = useCallback((event: MapMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature) {
      setCursor('grab');
      setHoveredDeadZone(null);
      return;
    }

    setCursor('pointer');
    if (feature.layer?.id === 'dead-zones-fill' && feature.properties) {
      setHoveredDeadZone(feature.properties as unknown as DeadZoneProperties);
    } else {
      setHoveredDeadZone(null);
    }
  }, []);

  return (
    <div
      className={cn(
        'relative h-full w-full overflow-hidden rounded-xl border border-slate-200 bg-[#f1f5f9] shadow-xs',
        compact ? 'min-h-[245px]' : 'min-h-[460px]',
        className,
      )}
    >
      <Map
        initialViewState={
          compact
            ? { longitude: 86.8, latitude: 22.9, zoom: 4.3 }
            : EASTERN_INDIA_VIEWPORT
        }
        mapboxAccessToken={tokenValid ? resolvedToken : undefined}
        mapStyle={useOfflineStyle ? OFFLINE_MAP_STYLE : ONLINE_MAP_STYLE}
        interactiveLayerIds={interactiveLayerIds}
        cursor={cursor}
        onClick={handleMapClick}
        onMouseMove={handleMapMouseMove}
        onMouseLeave={() => {
          setCursor('grab');
          setHoveredDeadZone(null);
        }}
        onError={() => setMapErrored(true)}
        style={{ width: '100%', height: '100%' }}
      >
        <NavigationControl position="top-right" />

        {/* Always-on Eastern India regional frame so offline vector mode remains anchored */}
        <Source
          id="offline-region-outline"
          type="geojson"
          data={OFFLINE_REGION_OUTLINE_GEOJSON}
        >
          <Layer
            id="offline-region-fill"
            type="fill"
            paint={{
              'fill-color': '#cbd5e1',
              'fill-opacity': useOfflineStyle ? 0.38 : 0.08,
            }}
          />
          <Layer
            id="offline-region-line"
            type="line"
            paint={{
              'line-color': '#94a3b8',
              'line-width': 1.25,
              'line-opacity': useOfflineStyle ? 0.85 : 0.3,
            }}
          />
        </Source>

        {/* 3 Always-visible Eastern India biologic highway corridors */}
        <Source
          id="corridor-routes"
          type="geojson"
          data={CORRIDOR_ROUTES_GEOJSON}
        >
          <Layer
            id="corridor-routes-casing"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': '#ffffff',
              'line-width': ['case', ['get', 'isSpur'], 5, 7],
              'line-opacity': 0.92,
            }}
          />
          <Layer
            id="corridor-routes-main"
            type="line"
            filter={['==', ['get', 'isSpur'], false]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 3.75,
              'line-opacity': 0.95,
            }}
          />
          <Layer
            id="corridor-routes-spur"
            type="line"
            filter={['==', ['get', 'isSpur'], true]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{
              'line-color': ['get', 'color'],
              'line-width': 2.5,
              'line-dasharray': [2, 1.5],
              'line-opacity': 0.95,
            }}
          />
        </Source>

        {/* Corridor route badges */}
        {CORRIDOR_BADGES.map((badge) => (
          <Marker
            key={badge.id}
            longitude={badge.coordinates[0]}
            latitude={badge.coordinates[1]}
            anchor="center"
          >
            <span
              className={cn(
                'pointer-events-none inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold shadow-xs whitespace-nowrap',
                badge.accentClass,
              )}
            >
              {badge.label}
            </span>
          </Marker>
        ))}

        {/* Layer 3: 4G Dead Zones */}
        {layers.deadZones && (
          <>
            <Source
              id="dead-zones"
              type="geojson"
              data={FOUR_G_DEAD_ZONES_GEOJSON}
            >
              <Layer
                id="dead-zones-fill"
                type="fill"
                paint={{ 'fill-color': '#d97706', 'fill-opacity': 0.18 }}
              />
              <Layer
                id="dead-zones-outline"
                type="line"
                paint={{
                  'line-color': '#b45309',
                  'line-width': 1.5,
                  'line-dasharray': [3, 2],
                }}
              />
            </Source>
            {FOUR_G_DEAD_ZONES_GEOJSON.features.map((feature) => {
              const [lng, lat] = getPolygonCentroid(
                feature.geometry.coordinates[0],
              );
              const props = feature.properties;
              return (
                <Marker
                  key={props.id}
                  longitude={lng}
                  latitude={lat}
                  anchor="center"
                >
                  <button
                    type="button"
                    aria-label={props.regionName}
                    title={`${props.regionName} — ${props.coverageNote}`}
                    onMouseEnter={() => setHoveredDeadZone(props)}
                    onMouseLeave={() => setHoveredDeadZone(null)}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActivePopup({
                        kind: 'deadZone',
                        coordinates: [lng, lat],
                        properties: props,
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-50/95 px-2 py-0.5 text-[10px] font-mono font-semibold text-amber-900 shadow-xs transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <WifiOff className="h-3 w-3 text-amber-700" aria-hidden="true" />
                    <span>4G Shadow</span>
                  </button>
                </Marker>
              );
            })}
          </>
        )}

        {/* Layer 4: IMD Heat / Cyclone Zones */}
        {layers.imdHazards && (
          <>
            <Source
              id="imd-hazards"
              type="geojson"
              data={mapLayers.imdHazards}
            >
              <Layer
                id="imd-hazards-fill"
                type="fill"
                paint={{
                  'fill-color': [
                    'match',
                    ['get', 'severity'],
                    'RED',
                    '#dc2626',
                    '#ea580c',
                  ],
                  'fill-opacity': 0.2,
                }}
              />
              <Layer
                id="imd-hazards-outline"
                type="line"
                paint={{
                  'line-color': [
                    'match',
                    ['get', 'severity'],
                    'RED',
                    '#b91c1c',
                    '#c2410c',
                  ],
                  'line-width': 1.75,
                }}
              />
            </Source>
            {mapLayers.imdHazards.features.map((feature) => {
              const [lng, lat] = getPolygonCentroid(
                feature.geometry.coordinates[0],
              );
              const props = feature.properties;
              const isRed = props.severity === 'RED';
              const heatTempMatch = props.name.match(/^\d+(?:\.\d+)?°C/)?.[0];
              return (
                <Marker
                  key={props.id}
                  longitude={lng}
                  latitude={lat}
                  anchor="center"
                >
                  <button
                    type="button"
                    aria-label={props.name}
                    title={`${props.name} — ${props.advisory}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActivePopup({
                        kind: 'imdHazard',
                        coordinates: [lng, lat],
                        properties: props,
                      });
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold shadow-xs transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2',
                      isRed
                        ? 'border-red-400 bg-red-50/95 text-red-900 focus-visible:ring-red-500'
                        : 'border-orange-400 bg-orange-50/95 text-orange-900 focus-visible:ring-orange-500',
                    )}
                  >
                    {props.hazardType === 'heatwave' ? (
                      <Flame className="h-3 w-3 text-red-600" aria-hidden="true" />
                    ) : (
                      <AlertTriangle
                        className="h-3 w-3 text-orange-600"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {props.hazardType === 'heatwave'
                        ? `${heatTempMatch ?? '46.2°C'} Heat`
                        : props.name.includes('Cyclone Arnab')
                          ? 'Cyclone Arnab'
                          : props.name || 'IMD Weather Alert'}
                    </span>
                  </button>
                </Marker>
              );
            })}
          </>
        )}

        {/* Layer 1: GDP Cold Rooms */}
        {layers.gdpRooms && (
          <>
            <Source
              id="gdp-cold-rooms"
              type="geojson"
              data={mapLayers.gdpColdRooms}
            >
              <Layer
                id="gdp-cold-rooms-halo"
                type="circle"
                paint={{
                  'circle-radius': 13,
                  'circle-color': '#059669',
                  'circle-opacity': 0.16,
                  'circle-stroke-width': 1,
                  'circle-stroke-color': '#059669',
                  'circle-stroke-opacity': 0.4,
                }}
              />
            </Source>
            {mapLayers.gdpColdRooms.features.map((feature) => {
              const [lng, lat] = feature.geometry.coordinates;
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
                return null;
              }
              const props = feature.properties;
              return (
                <Marker
                  key={props.id}
                  longitude={lng}
                  latitude={lat}
                  anchor="center"
                >
                  <button
                    type="button"
                    aria-label={`${props.name} (${props.city})`}
                    title={`${props.name} • ${props.tempRangeC} GDP ${props.facilityType}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActivePopup({
                        kind: 'gdpRoom',
                        coordinates: [lng, lat],
                        properties: props,
                      });
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-emerald-200 bg-emerald-600 text-white shadow-sm transition-transform hover:scale-110">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </button>
                </Marker>
              );
            })}
          </>
        )}

        {/* Layer 2: Blacklisted Potato Stores */}
        {layers.potatoStores && (
          <>
            <Source
              id="blacklisted-potato-stores"
              type="geojson"
              data={mapLayers.blacklistedPotatoStores}
            >
              <Layer
                id="blacklisted-potato-stores-halo"
                type="circle"
                paint={{
                  'circle-radius': 11,
                  'circle-color': '#64748b',
                  'circle-opacity': 0.16,
                  'circle-stroke-width': 1,
                  'circle-stroke-color': '#475569',
                  'circle-stroke-opacity': 0.4,
                }}
              />
            </Source>
            {mapLayers.blacklistedPotatoStores.features.map((feature) => {
              const [lng, lat] = feature.geometry.coordinates;
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
                return null;
              }
              const props = feature.properties;
              return (
                <Marker
                  key={props.id}
                  longitude={lng}
                  latitude={lat}
                  anchor="center"
                >
                  <button
                    type="button"
                    aria-label={props.name}
                    title={`${props.popupTitle} (${props.storageProfile})`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActivePopup({
                        kind: 'potatoStore',
                        coordinates: [lng, lat],
                        properties: props,
                      });
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
                  >
                    <span className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-slate-600 text-white shadow-sm transition-transform hover:scale-110">
                      <X className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                    </span>
                  </button>
                </Marker>
              );
            })}
          </>
        )}

        {/* Clickable status-coded shipment truck markers */}
        {shipments.map((shipment) => {
          const [lng, lat] = shipment.coordinates;
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
            return null;
          }
          const style = SHIPMENT_STATUS_STYLES[shipment.status];
          const isLocked = shipment.status === 'LOCKED';
          const isSelected = selectedShipmentId === shipment.id;
          const tooltip = formatTruckTooltip(shipment);

          return (
            <Marker
              key={shipment.id}
              longitude={lng}
              latitude={lat}
              anchor="center"
            >
              <button
                type="button"
                data-status={shipment.status}
                aria-label={`Shipment ${shipment.id}: ${shipment.biologicName}, status ${shipment.status}, RTA ${shipment.rtaHours.toFixed(1)}h / RTT ${shipment.rttHours.toFixed(1)}h`}
                title={tooltip}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectShipment(shipment.id);
                }}
                className={cn(
                  'group relative flex items-center gap-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2',
                  isSelected && 'scale-110',
                )}
              >
                <span className="relative flex h-8 w-8 items-center justify-center">
                  {isLocked && (
                    <span
                      data-testid="locked-pulse-ring"
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-red-500/45 animate-ping"
                    />
                  )}
                  <span
                    className={cn(
                      'relative flex h-8 w-8 items-center justify-center rounded-full border-2 text-white shadow-md transition-transform group-hover:scale-110',
                      style.bg,
                      style.border,
                      isSelected && 'ring-2 ring-slate-900 ring-offset-1',
                    )}
                  >
                    <Truck className="h-4 w-4" aria-hidden="true" />
                  </span>
                </span>

                <span
                  className={cn(
                    'hidden sm:inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-mono font-semibold shadow-xs whitespace-nowrap',
                    style.badge,
                  )}
                >
                  {shipment.id}
                </span>
              </button>
            </Marker>
          );
        })}

        {/* Clinical / Regulatory Popup */}
        {activePopup && (
          <Popup
            longitude={activePopup.coordinates[0]}
            latitude={activePopup.coordinates[1]}
            anchor="top"
            closeButton
            closeOnClick={false}
            maxWidth="280px"
            onClose={() => setActivePopup(null)}
          >
            <div className="pr-3 py-0.5">{renderPopupContent(activePopup)}</div>
          </Popup>
        )}
      </Map>

      {/* Top-Left Compact Glassmorphic Layer Dock & Basemap Pill */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-2 max-w-[265px]">
        <div
          className={cn(
            'pointer-events-auto inline-flex items-center gap-1.5 self-start rounded-full border px-2.5 py-1 text-[10.5px] font-mono font-semibold shadow-sm backdrop-blur-md',
            useOfflineStyle
              ? 'border-amber-300/90 bg-amber-50/90 text-amber-900'
              : 'border-white/70 bg-white/90 text-slate-700',
          )}
        >
          <Radio
            className={cn(
              'h-3 w-3 shrink-0',
              useOfflineStyle ? 'text-amber-600' : 'text-emerald-600',
            )}
            aria-hidden="true"
          />
          <span>
            {useOfflineStyle
              ? 'Mapbox GL JS • Offline GeoJSON Vector Mode'
              : 'Mapbox GL JS • Light v11'}
          </span>
        </div>

        <section
          aria-label="Corridor map layer controls"
          className="pointer-events-auto rounded-2xl border border-white/80 bg-white/90 p-2.5 shadow-lg backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => setOverlaysOpen((prev) => !prev)}
            aria-expanded={overlaysOpen}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-0.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-500',
              overlaysOpen ? 'mb-2' : 'mb-0',
            )}
          >
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <span>Map Overlays</span>
            </span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
              {Object.values(layers).filter(Boolean).length}/4
            </span>
          </button>

          {overlaysOpen && (
            <div className="space-y-1.5">
            {LAYER_TOGGLE_CONFIGS.map((item) => {
              const enabled = layers[item.key];
              const switchId = `corridor-layer-switch-${item.key}`;
              return (
                <div
                  key={item.key}
                  title={item.subtitle}
                  className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-slate-100/70"
                >
                  <label
                    htmlFor={switchId}
                    className="flex flex-1 cursor-pointer items-center gap-2 min-w-0 py-1"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'h-2.5 w-2.5 shrink-0 rounded-full border',
                        item.swatchClass,
                      )}
                    />
                    <span className="text-[11.5px] font-semibold text-slate-800 leading-tight truncate">
                      {item.label}
                    </span>
                  </label>

                  <button
                    id={switchId}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.label}
                    onClick={() => toggleLayer(item.key)}
                    className="group relative inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-end focus-visible:outline-none"
                  >
                    <span
                      className={cn(
                        'relative inline-flex h-4.5 w-8 items-center rounded-full border transition-colors group-focus-visible:ring-2 group-focus-visible:ring-orange-400 group-focus-visible:ring-offset-1',
                        enabled
                          ? 'border-emerald-600 bg-emerald-600'
                          : 'border-slate-300 bg-slate-200',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform',
                          enabled ? 'translate-x-4' : 'translate-x-0.5',
                        )}
                      />
                    </span>
                  </button>
                </div>
              );
            })}
            </div>
          )}
        </section>
      </div>

      {/* Hover inspection banner for 4G Dead Zones */}
      {hoveredDeadZone && (
        <div
          role="status"
          className="pointer-events-none absolute top-14 right-3 z-10 max-w-xs rounded-xl border border-amber-300/90 bg-amber-50/95 px-3 py-2 text-[11px] text-amber-950 shadow-lg backdrop-blur-md animate-toast-in"
        >
          <div className="font-semibold flex items-center gap-1.5">
            <WifiOff className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            <span>{hoveredDeadZone.regionName}</span>
          </div>
          <p className="mt-0.5 leading-snug text-amber-900">
            {hoveredDeadZone.coverageNote}
          </p>
        </div>
      )}

      {/* Bottom-Left Ultra-Compact Glassmorphic Legend */}
      <div className="pointer-events-auto absolute bottom-3 left-3 z-10 rounded-full border border-white/80 bg-white/90 px-3.5 py-1.5 text-[10.5px] text-slate-700 shadow-md backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1 font-medium">
            <span className="h-2.5 w-2.5 rounded-full bg-[#059669]" />
            SAFE
          </span>
          <span className="inline-flex items-center gap-1 font-medium">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
            WARNING
          </span>
          <span className="inline-flex items-center gap-1 font-medium">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" />
            LOCKED
          </span>
          <span className="text-slate-300" aria-hidden="true">
            |
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <span className="h-0.5 w-3 bg-[#0284c7]" />
            NH-16
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <span className="h-0.5 w-3 bg-[#0f766e]" />
            NH-19
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <span className="h-0.5 w-3 bg-[#4f46e5]" />
            NH-12/27
          </span>
        </div>
      </div>
    </div>
  );
}
