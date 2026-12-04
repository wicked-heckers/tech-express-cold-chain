import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplaySnapshotsData, ShipmentSummary } from '../../../api/types';
import { OFFLINE_MAP_STYLE } from '../../../data/corridors';
import replaySnapshotsRaw from '../../../data/replaySnapshots.json';
import { CorridorMap } from '../CorridorMap';

interface CapturedMapProps {
  initialViewState?: { longitude: number; latitude: number; zoom: number };
  mapStyle?: unknown;
  mapboxAccessToken?: string;
  interactiveLayerIds?: string[];
  onError?: (event: unknown) => void;
  onClick?: (event: unknown) => void;
}

const mapMockState = vi.hoisted(() => ({
  lastProps: null as CapturedMapProps | null,
}));

vi.mock('react-map-gl/mapbox', () => {
  const Map = ({
    children,
    initialViewState,
    mapStyle,
    mapboxAccessToken,
    interactiveLayerIds,
    onError,
    onClick,
  }: CapturedMapProps & { children?: React.ReactNode }) => {
    mapMockState.lastProps = {
      initialViewState,
      mapStyle,
      mapboxAccessToken,
      interactiveLayerIds,
      onError,
      onClick,
    };

    const styleLabel =
      typeof mapStyle === 'string'
        ? mapStyle
        : (mapStyle as { name?: string } | undefined)?.name ?? 'custom-style';

    return (
      <div
        data-testid="mapbox-map"
        data-map-style={styleLabel}
        data-token={mapboxAccessToken ?? ''}
      >
        <button
          type="button"
          data-testid="trigger-map-error"
          onClick={() => onError?.({ error: new Error('Tile request failed') })}
        >
          Trigger Map Error
        </button>
        {children}
      </div>
    );
  };

  const Source = ({
    id,
    children,
  }: {
    id?: string;
    children?: React.ReactNode;
  }) => (
    <div data-testid={`map-source-${id}`} data-source-id={id}>
      {children}
    </div>
  );

  const Layer = ({ id, type }: { id?: string; type?: string }) => (
    <div data-testid={`map-layer-${id}`} data-layer-id={id} data-layer-type={type} />
  );

  const Marker = ({
    longitude,
    latitude,
    children,
  }: {
    longitude: number;
    latitude: number;
    children?: React.ReactNode;
  }) => (
    <div data-testid="map-marker" data-lng={longitude} data-lat={latitude}>
      {children}
    </div>
  );

  const Popup = ({
    longitude,
    latitude,
    onClose,
    children,
  }: {
    longitude: number;
    latitude: number;
    onClose?: () => void;
    children?: React.ReactNode;
  }) => (
    <div data-testid="map-popup" data-lng={longitude} data-lat={latitude}>
      <button
        type="button"
        aria-label="Close map popup"
        onClick={() => onClose?.()}
      >
        Close
      </button>
      {children}
    </div>
  );

  const NavigationControl = ({ position }: { position?: string }) => (
    <div data-testid="map-navigation-control" data-position={position} />
  );

  return {
    default: Map,
    Map,
    Source,
    Layer,
    Marker,
    Popup,
    NavigationControl,
  };
});

const replaySnapshots = replaySnapshotsRaw as unknown as ReplaySnapshotsData;
const SAMPLE_SHIPMENTS: ShipmentSummary[] = replaySnapshots.shipments;

describe('CorridorMap', () => {
  beforeEach(() => {
    mapMockState.lastProps = null;
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('initializes Mapbox GL JS with Eastern India viewport [86.8, 22.8], zoom 5.5, NavigationControl, and all corridors', () => {
    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );

    expect(mapMockState.lastProps?.initialViewState).toEqual({
      longitude: 86.8,
      latitude: 22.8,
      zoom: 5.5,
    });
    expect(screen.getByTestId('map-navigation-control')).toHaveAttribute(
      'data-position',
      'top-right',
    );
    expect(screen.getByTestId('map-source-offline-region-outline')).toBeInTheDocument();
    expect(screen.getByTestId('map-source-corridor-routes')).toBeInTheDocument();
    expect(screen.getByText('NH-16 · Lane A')).toBeInTheDocument();
    expect(screen.getByText('NH-19 · Lane B')).toBeInTheDocument();
    expect(screen.getByText('NH-12/27 · Lane C')).toBeInTheDocument();
  });

  it('uses OFFLINE_MAP_STYLE in REPLAY mode even when a valid Mapbox token is configured', () => {
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test_live_mapbox_token_123');

    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );

    expect(mapMockState.lastProps?.mapStyle).toEqual(OFFLINE_MAP_STYLE);
    expect(
      screen.getByText('Mapbox GL JS • Offline GeoJSON Vector Mode'),
    ).toBeInTheDocument();
  });

  it('falls back to OFFLINE_MAP_STYLE when VITE_MAPBOX_TOKEN is missing or placeholder in LIVE mode', () => {
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.your_mapbox_public_token_here');

    const { rerender } = render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="LIVE"
      />,
    );

    expect(mapMockState.lastProps?.mapStyle).toEqual(OFFLINE_MAP_STYLE);
    expect(
      screen.getByText('Mapbox GL JS • Offline GeoJSON Vector Mode'),
    ).toBeInTheDocument();

    vi.stubEnv('VITE_MAPBOX_TOKEN', '');
    rerender(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="LIVE"
      />,
    );

    expect(mapMockState.lastProps?.mapStyle).toEqual(OFFLINE_MAP_STYLE);
  });

  it('uses mapbox://styles/mapbox/light-v11 in LIVE mode with a valid token and switches to offline on Mapbox onError', () => {
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test_live_mapbox_token_123');

    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="LIVE"
      />,
    );

    expect(mapMockState.lastProps?.mapStyle).toBe(
      'mapbox://styles/mapbox/light-v11',
    );
    expect(screen.getByText('Mapbox GL JS • Light v11')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('trigger-map-error'));

    expect(mapMockState.lastProps?.mapStyle).toEqual(OFFLINE_MAP_STYLE);
    expect(
      screen.getByText('Mapbox GL JS • Offline GeoJSON Vector Mode'),
    ).toBeInTheDocument();
  });

  it('renders 4 floating layer toggles defaulted to true and toggles their GeoJSON sources/layers on and off', () => {
    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );

    const toggleSpecs = [
      { label: /GDP Cold Rooms/i, sourceId: 'map-source-gdp-cold-rooms' },
      {
        label: /Blacklisted Potato Stores/i,
        sourceId: 'map-source-blacklisted-potato-stores',
      },
      { label: /4G Dead Zones/i, sourceId: 'map-source-dead-zones' },
      { label: /IMD Heat\/Cyclone/i, sourceId: 'map-source-imd-hazards' },
    ];

    for (const spec of toggleSpecs) {
      const toggle = screen.getByRole('switch', { name: spec.label });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId(spec.sourceId)).toBeInTheDocument();

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByTestId(spec.sourceId)).not.toBeInTheDocument();

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId(spec.sourceId)).toBeInTheDocument();
    }
  });

  it('opens clinical/regulatory popups when clicking GDP Cold Rooms, Blacklisted Potato Stores, 4G Dead Zones, and IMD Heat/Cyclone features', () => {
    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );

    // 1. GDP Cold Room popup
    fireEvent.click(
      screen.getByRole('button', { name: /Tata Medical Center Kolkata/i }),
    );
    let popup = screen.getByTestId('map-popup');
    expect(within(popup).getByText('Tata Medical Center Kolkata')).toBeInTheDocument();
    expect(within(popup).getByText(/2–8°C/i)).toBeInTheDocument();

    // 2. Blacklisted Potato Store popup
    fireEvent.click(
      screen.getByRole('button', { name: /Singur Agro Tuber Cold Store/i }),
    );
    popup = screen.getByTestId('map-popup');
    expect(
      within(popup).getByText(/BLACKLISTED — Singur Agro Tuber Cold Store/i),
    ).toBeInTheDocument();
    expect(
      within(popup).getByText(/Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation/i),
    ).toBeInTheDocument();

    // 3. 4G Dead Zone popup
    fireEvent.click(
      screen.getByRole('button', { name: /Kandhamal Telecom Shadow Belt/i }),
    );
    popup = screen.getByTestId('map-popup');
    expect(
      within(popup).getByText(/1,789 villages without 4G/i),
    ).toBeInTheDocument();

    // 4. IMD Heat/Cyclone popup
    fireEvent.click(
      screen.getByRole('button', {
        name: /46\.2°C Jharsuguda–Boudh–Bolangir Heat Belt/i,
      }),
    );
    popup = screen.getByTestId('map-popup');
    expect(
      within(popup).getByText(/46\.2°C ambient \/ 52°C van cabin roof sol-air load/i),
    ).toBeInTheDocument();

    // Closing popup dismisses it
    fireEvent.click(screen.getByRole('button', { name: /Close map popup/i }));
    expect(screen.queryByTestId('map-popup')).not.toBeInTheDocument();

    // Hovering 4G Dead Zone displays Odisha offline flash sync status note
    const deadZoneBtn = screen.getByRole('button', {
      name: /Kandhamal Telecom Shadow Belt/i,
    });
    fireEvent.mouseEnter(deadZoneBtn);
    expect(
      within(screen.getByRole('status')).getByText(/1,789 villages without 4G/i),
    ).toBeInTheDocument();
    fireEvent.mouseLeave(deadZoneBtn);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders status-coded truck markers in [lng, lat] order with RTA/RTT tooltips, pulsing LOCKED ring, and invokes onSelectShipment on click', () => {
    const onSelectShipment = vi.fn();

    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={onSelectShipment}
        mode="REPLAY"
      />,
    );

    const safeShipment = SAMPLE_SHIPMENTS.find((s) => s.status === 'SAFE')!;
    const warningShipment = SAMPLE_SHIPMENTS.find((s) => s.status === 'WARNING')!;
    const lockedShipment = SAMPLE_SHIPMENTS.find((s) => s.status === 'LOCKED')!;

    const safeBtn = screen.getByRole('button', {
      name: new RegExp(`Shipment ${safeShipment.id}`, 'i'),
    });
    const warningBtn = screen.getByRole('button', {
      name: new RegExp(`Shipment ${warningShipment.id}`, 'i'),
    });
    const lockedBtn = screen.getByRole('button', {
      name: new RegExp(`Shipment ${lockedShipment.id}`, 'i'),
    });

    // Coordinate order [longitude, latitude] on Marker wrapper
    const lockedMarker = lockedBtn.closest('[data-testid="map-marker"]');
    expect(lockedMarker).toHaveAttribute(
      'data-lng',
      String(lockedShipment.coordinates[0]),
    );
    expect(lockedMarker).toHaveAttribute(
      'data-lat',
      String(lockedShipment.coordinates[1]),
    );

    // Tooltip contains id, biologicName, and RTA / RTT
    expect(warningBtn.getAttribute('title')).toContain(warningShipment.id);
    expect(warningBtn.getAttribute('title')).toContain(
      warningShipment.biologicName,
    );
    expect(warningBtn.getAttribute('title')).toMatch(/RTA.*RTT/i);

    // Status color coding & pulsing crimson ring for LOCKED
    expect(safeBtn).toHaveAttribute('data-status', 'SAFE');
    expect(warningBtn).toHaveAttribute('data-status', 'WARNING');
    expect(lockedBtn).toHaveAttribute('data-status', 'LOCKED');
    expect(
      lockedBtn.querySelector('[data-testid="locked-pulse-ring"]'),
    ).toBeInTheDocument();

    fireEvent.click(lockedBtn);
    expect(onSelectShipment).toHaveBeenCalledTimes(1);
    expect(onSelectShipment).toHaveBeenCalledWith(lockedShipment.id);
  });

  it('clears an open popup when its layer is toggled off and clears hovered dead zone when 4G Dead Zones is toggled off', () => {
    render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );

    // Open a GDP Cold Room popup
    fireEvent.click(
      screen.getByRole('button', { name: /Tata Medical Center Kolkata/i }),
    );
    expect(screen.getByTestId('map-popup')).toBeInTheDocument();

    // Toggling an unrelated layer off leaves the GDP Cold Room popup open
    fireEvent.click(
      screen.getByRole('switch', { name: /Blacklisted Potato Stores/i }),
    );
    expect(screen.getByTestId('map-popup')).toBeInTheDocument();

    // Toggling GDP Cold Rooms off clears the open popup
    fireEvent.click(screen.getByRole('switch', { name: /GDP Cold Rooms/i }));
    expect(screen.queryByTestId('map-popup')).not.toBeInTheDocument();

    // Hover and open a 4G Dead Zone popup, then toggle 4G Dead Zones off
    const deadZoneBtn = screen.getByRole('button', {
      name: /Kandhamal Telecom Shadow Belt/i,
    });
    fireEvent.mouseEnter(deadZoneBtn);
    fireEvent.click(deadZoneBtn);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByTestId('map-popup')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: /4G Dead Zones/i }));
    expect(screen.queryByTestId('map-popup')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('resets mapErrored on mode change and dismisses active popup when clicking empty map canvas', () => {
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test_live_mapbox_token_123');

    const { rerender } = render(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="LIVE"
      />,
    );

    expect(screen.getByTestId('mapbox-map')).toHaveAttribute(
      'data-map-style',
      'mapbox://styles/mapbox/light-v11',
    );

    fireEvent.click(screen.getByTestId('trigger-map-error'));
    expect(screen.getByTestId('mapbox-map')).toHaveAttribute(
      'data-map-style',
      OFFLINE_MAP_STYLE.name,
    );

    rerender(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="REPLAY"
      />,
    );
    rerender(
      <CorridorMap
        shipments={SAMPLE_SHIPMENTS}
        onSelectShipment={vi.fn()}
        mode="LIVE"
      />,
    );

    expect(screen.getByTestId('mapbox-map')).toHaveAttribute(
      'data-map-style',
      'mapbox://styles/mapbox/light-v11',
    );

    // Open a popup then click empty canvas -> popup closes
    fireEvent.click(
      screen.getByRole('button', { name: /Tata Medical Center Kolkata/i }),
    );
    expect(screen.getByTestId('map-popup')).toBeInTheDocument();

    act(() => {
      mapMockState.lastProps?.onClick?.({ features: [] });
    });
    expect(screen.queryByTestId('map-popup')).not.toBeInTheDocument();
  });
});
