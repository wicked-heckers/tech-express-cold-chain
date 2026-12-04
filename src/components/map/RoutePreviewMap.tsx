import { useEffect, useMemo, useState } from 'react';
import 'mapbox-gl/dist/mapbox-gl.css';
import Map, { Layer, Marker, NavigationControl, Source } from 'react-map-gl/mapbox';
import { Navigation } from 'lucide-react';
import { OFFLINE_MAP_STYLE } from '../../data/corridors';

const PLACEHOLDER_MAPBOX_TOKEN = 'pk.your_mapbox_public_token_here';

interface RoutePreviewMapProps {
  originLabel: string;
  destinationLabel: string;
  originCoords?: [number, number];
  destCoords?: [number, number];
  routeGeometry?: [number, number][];
  routeDistanceKm?: number;
  routingSource?: string;
}

export function RoutePreviewMap({
  originLabel,
  destinationLabel,
  originCoords,
  destCoords,
  routeGeometry,
  routeDistanceKm,
  routingSource,
}: RoutePreviewMapProps) {
  const rawToken = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
  const token =
    rawToken && rawToken.trim().length > 0 && rawToken.trim() !== PLACEHOLDER_MAPBOX_TOKEN
      ? rawToken.trim()
      : undefined;
  const [mapErrored, setMapErrored] = useState(false);

  useEffect(() => {
    setMapErrored(false);
  }, [token]);

  const hasCoords = Boolean(
    originCoords &&
      destCoords &&
      Number.isFinite(originCoords[0]) &&
      Number.isFinite(originCoords[1]) &&
      Number.isFinite(destCoords[0]) &&
      Number.isFinite(destCoords[1]),
  );
  const lineCoords = useMemo<[number, number][]>(() => {
    if (routeGeometry && routeGeometry.length >= 2) {
      return routeGeometry;
    }
    if (originCoords && destCoords) {
      return [originCoords, destCoords];
    }
    return [];
  }, [routeGeometry, originCoords, destCoords]);

  const routeGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features:
        lineCoords.length >= 2
          ? [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: {
                  type: 'LineString' as const,
                  coordinates: lineCoords,
                },
              },
            ]
          : [],
    }),
    [lineCoords],
  );

  const viewState = useMemo(() => {
    if (!originCoords || !destCoords) {
      return { longitude: 78.9629, latitude: 20.5937, zoom: 4.5 };
    }
    const midLon = (originCoords[0] + destCoords[0]) / 2;
    const midLat = (originCoords[1] + destCoords[1]) / 2;
    const span = Math.max(
      Math.abs(originCoords[0] - destCoords[0]),
      Math.abs(originCoords[1] - destCoords[1]),
    );
    const zoom = span > 15 ? 3.5 : span > 6 ? 5 : span > 2 ? 6.5 : 8;
    return { longitude: midLon, latitude: midLat, zoom };
  }, [originCoords, destCoords]);

  if (!hasCoords || import.meta.env.MODE === 'test') {
    return null;
  }

  const mapStyle =
    token && !mapErrored
      ? 'mapbox://styles/mapbox/streets-v12'
      : OFFLINE_MAP_STYLE;

  return (
    <div className="rounded-xl border-2 border-slate-200 bg-white overflow-hidden shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Navigation className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span className="text-xs font-black uppercase tracking-wider text-slate-900">
            Live Road Route: {originLabel} → {destinationLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-bold text-slate-600 tabular-telemetry">
          {routeDistanceKm != null && <span>{routeDistanceKm.toFixed(1)} km</span>}
          {routingSource && (
            <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold uppercase text-emerald-800">
              {routingSource}
            </span>
          )}
        </div>
      </div>

      <div className="relative h-64 w-full">
        <Map
          key={`${originCoords?.[0]},${originCoords?.[1]}-${destCoords?.[0]},${destCoords?.[1]}`}
          mapboxAccessToken={token}
          initialViewState={viewState}
          mapStyle={mapStyle as never}
          onError={() => setMapErrored(true)}
          style={{ width: '100%', height: '100%' }}
        >
          <NavigationControl position="top-right" />
          {lineCoords.length >= 2 && (
            <Source id="custom-route" type="geojson" data={routeGeoJson}>
              <Layer
                id="custom-route-line"
                type="line"
                paint={{
                  'line-color': '#0284c7',
                  'line-width': 4.5,
                  'line-opacity': 0.9,
                }}
              />
            </Source>
          )}
          {originCoords && (
            <Marker longitude={originCoords[0]} latitude={originCoords[1]} anchor="bottom">
              <div className="rounded-full border-2 border-white bg-emerald-600 px-2 py-0.5 text-[10px] font-black text-white shadow">
                A: {originLabel}
              </div>
            </Marker>
          )}
          {destCoords && (
            <Marker longitude={destCoords[0]} latitude={destCoords[1]} anchor="bottom">
              <div className="rounded-full border-2 border-white bg-rose-600 px-2 py-0.5 text-[10px] font-black text-white shadow">
                B: {destinationLabel}
              </div>
            </Marker>
          )}
        </Map>
      </div>
    </div>
  );
}
