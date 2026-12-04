import { useState } from 'react';
import { MapPin, Navigation, Sparkles } from 'lucide-react';
import type { AppMode, ShipmentSummary } from '../../api/types';
import { CorridorMap } from '../map/CorridorMap';

export interface EasternIndiaMiniMapProps {
  shipments: ShipmentSummary[];
  mode: AppMode;
  selectedShipmentId?: string;
  onSelectShipment: (shipmentId: string) => void;
}

interface CorridorNode {
  id: string;
  name: string;
  corridor: 'NH-16' | 'NH-19' | 'Siliguri';
  x: number;
  y: number;
  shipmentsCount: number;
  tempLabel: string;
  shipmentId?: string;
}

const CORRIDOR_NODES: readonly CorridorNode[] = [
  {
    id: 'siliguri',
    name: 'Siliguri Hub',
    corridor: 'Siliguri',
    x: 325,
    y: 52,
    shipmentsCount: 642,
    tempLabel: '4.1°C',
    shipmentId: 'SHP-NH12-003',
  },
  {
    id: 'patna',
    name: 'Patna CFA',
    corridor: 'NH-19',
    x: 132,
    y: 78,
    shipmentsCount: 518,
    tempLabel: '4.4°C',
    shipmentId: 'SHP-NH19-002',
  },
  {
    id: 'kolkata',
    name: 'Kolkata Hub',
    corridor: 'NH-19',
    x: 278,
    y: 160,
    shipmentsCount: 840,
    tempLabel: '3.9°C',
    shipmentId: 'SHP-NH16-001',
  },
  {
    id: 'bhubaneswar',
    name: 'Bhubaneswar',
    corridor: 'NH-16',
    x: 162,
    y: 234,
    shipmentsCount: 561,
    tempLabel: '2.4°C',
    shipmentId: 'SHP-NH16-001',
  },
];

/**
 * Stylized minimalist Eastern India Distribution Map featuring NH-16, NH-19,
 * and Siliguri routes, the dark "2,561 shipments" summary tooltip, and an
 * instant toggle into the full Mapbox CorridorMap view.
 */
export function EasternIndiaMiniMap({
  shipments,
  mode,
  selectedShipmentId,
  onSelectShipment,
}: EasternIndiaMiniMapProps) {
  const [showFullMapbox, setShowFullMapbox] = useState(false);
  const [hoveredNode, setHoveredNode] = useState<CorridorNode>(CORRIDOR_NODES[2]);

  if (showFullMapbox) {
    return (
      <div className="relative flex flex-col h-full min-h-[290px]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-bold tracking-tight text-slate-900">
              Distribution Map (Eastern India)
            </h2>
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-600">
              Interactive Layers
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowFullMapbox(false)}
            className="rounded-full bg-white/90 border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
          >
            Minimal View
          </button>
        </div>
        <div className="relative h-[265px] rounded-2xl overflow-hidden border border-slate-200/80">
          <CorridorMap
            shipments={shipments}
            mode={mode}
            selectedShipmentId={selectedShipmentId}
            onSelectShipment={onSelectShipment}
            compact
            className="h-full border-0 rounded-none shadow-none"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col h-full min-h-[285px]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div>
          <h2 className="text-[14px] font-bold tracking-tight text-slate-900">
            Distribution Map (Eastern India)
          </h2>
          <p className="text-[11px] text-slate-400 font-medium">
            Corridors: NH-16 Coastal · NH-19 · Siliguri Link
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowFullMapbox(true)}
          className="inline-flex items-center gap-1 rounded-full bg-white/80 border border-white px-2.5 py-1 text-[10.5px] font-semibold text-slate-600 shadow-2xs transition-all hover:bg-white hover:text-slate-900"
        >
          <Sparkles className="h-3 w-3 text-indigo-500" aria-hidden="true" />
          <span>Mapbox GIS</span>
        </button>
      </div>

      {/* Stylized Light Gray-Blue Regional Vector Canvas */}
      <div className="relative flex-1 rounded-2xl bg-gradient-to-br from-[#EEF2F7] via-[#E5ECF4] to-[#DCE5F0] border border-white/80 overflow-hidden shadow-inner">
        <svg
          viewBox="0 0 420 270"
          className="h-full w-full select-none"
          role="img"
          aria-label="Eastern India cold-chain distribution routes NH-16, NH-19, and Siliguri"
        >
          <defs>
            <linearGradient id="landFill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F8FAFC" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0.85" />
            </linearGradient>
            <linearGradient id="routeGlow" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6366F1" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
          </defs>

          {/* Subtle Latitude/Longitude Grid */}
          <g stroke="#CBD5E1" strokeOpacity="0.35" strokeWidth="0.75" strokeDasharray="3 4">
            <line x1="0" y1="68" x2="420" y2="68" />
            <line x1="0" y1="135" x2="420" y2="135" />
            <line x1="0" y1="202" x2="420" y2="202" />
            <line x1="105" y1="0" x2="105" y2="270" />
            <line x1="210" y1="0" x2="210" y2="270" />
            <line x1="315" y1="0" x2="315" y2="270" />
          </g>

          {/* Abstracted Eastern India Landmass Silhouette (Bihar, Jharkhand, WB, Odisha) */}
          <path
            d="M72 44 L170 36 L246 48 L308 24 L374 34 L388 78 L344 106 L332 152 L302 184 L268 206 L220 232 L176 254 L108 246 L68 204 L58 148 L78 102 Z"
            fill="url(#landFill)"
            stroke="#FFFFFF"
            strokeWidth="2.5"
          />

          {/* Bay of Bengal subtle coastline wave */}
          <path
            d="M312 182 Q335 215 262 256"
            fill="none"
            stroke="#BAE6FD"
            strokeOpacity="0.65"
            strokeWidth="2"
            strokeDasharray="4 4"
          />
          <text
            x="306"
            y="236"
            fill="#94A3B8"
            fontSize="9.5"
            fontWeight="600"
            letterSpacing="0.14em"
          >
            BAY OF BENGAL
          </text>

          {/* Route NH-19: Patna -> Kolkata */}
          <path
            d="M132 78 C176 92, 224 128, 278 160"
            fill="none"
            stroke="#818CF8"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray="5 4"
          />
          {/* Route Siliguri: Kolkata -> Siliguri */}
          <path
            d="M278 160 C298 122, 314 90, 325 52"
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          {/* Route NH-16: Kolkata -> Cuttack -> Bhubaneswar */}
          <path
            d="M278 160 C244 192, 204 214, 162 234"
            fill="none"
            stroke="url(#routeGlow)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />

          {/* Corridor Label Pills */}
          <g transform="translate(178, 96)">
            <rect width="46" height="17" rx="8.5" fill="#FFFFFF" stroke="#E2E8F0" />
            <text
              x="23"
              y="11.5"
              textAnchor="middle"
              fill="#475569"
              fontSize="8.5"
              fontWeight="700"
            >
              NH-19
            </text>
          </g>

          <g transform="translate(310, 98)">
            <rect width="50" height="17" rx="8.5" fill="#FFFFFF" stroke="#E2E8F0" />
            <text
              x="25"
              y="11.5"
              textAnchor="middle"
              fill="#0284C7"
              fontSize="8.5"
              fontWeight="700"
            >
              Siliguri
            </text>
          </g>

          <g transform="translate(212, 206)">
            <rect width="46" height="17" rx="8.5" fill="#151B28" />
            <text
              x="23"
              y="11.5"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="8.5"
              fontWeight="700"
            >
              NH-16
            </text>
          </g>

          {/* Interactive Hub Markers */}
          {CORRIDOR_NODES.map((node) => {
            const isHovered = hoveredNode.id === node.id;
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredNode(node)}
                onClick={() => {
                  setHoveredNode(node);
                  if (node.shipmentId) {
                    onSelectShipment(node.shipmentId);
                  }
                }}
              >
                {isHovered && (
                  <circle r="13" fill="#10B981" fillOpacity="0.18" />
                )}
                <circle
                  r={isHovered ? 6.5 : 5}
                  fill={isHovered ? '#10B981' : '#FFFFFF'}
                  stroke={isHovered ? '#FFFFFF' : '#475569'}
                  strokeWidth="2.2"
                />
                <text
                  x={node.x > 250 ? -10 : 10}
                  y="3"
                  textAnchor={node.x > 250 ? 'end' : 'start'}
                  fill="#334155"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  {node.name}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Dark Floating Tooltip: "2,561 shipments" */}
        <div
          className="absolute top-3 left-3 rounded-2xl bg-[#151B28]/95 backdrop-blur-md px-3.5 py-2 text-white shadow-[0_14px_30px_-10px_rgba(15,23,42,0.45)] border border-white/10"
          data-testid="distribution-map-tooltip"
        >
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-emerald-400" />
            <span className="text-[12.5px] font-bold tracking-tight tabular-telemetry">
              2,561 shipments
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-slate-300 flex items-center gap-1">
            <MapPin className="h-2.5 w-2.5 text-indigo-300" aria-hidden="true" />
            <span>
              {hoveredNode.name} · {hoveredNode.corridor} ({hoveredNode.tempLabel})
            </span>
          </p>
        </div>

        {/* Bottom-right live active route pill */}
        <div className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/90 backdrop-blur-md px-2.5 py-1 text-[10px] font-semibold text-slate-700 shadow-xs border border-white">
          <Navigation className="h-2.5 w-2.5 text-emerald-600" aria-hidden="true" />
          <span>{shipments.length} Live Corridors Synced</span>
        </div>
      </div>
    </div>
  );
}
