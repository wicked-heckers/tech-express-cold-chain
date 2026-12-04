import { describe, expect, it } from 'vitest';
import type {
  PackagingTierId,
  PresetCorridorId,
  ReplaySnapshotsData,
  StressScenarioId,
} from '../../api/types';
import {
  BLACKLISTED_POTATO_STORES_GEOJSON,
  CORRIDOR_METADATA,
  CORRIDOR_ROUTES_GEOJSON,
  FOUR_G_DEAD_ZONES_GEOJSON,
  GDP_COLD_ROOMS_GEOJSON,
  IMD_HEAT_CYCLONE_GEOJSON,
  OFFLINE_MAP_STYLE,
  OFFLINE_REGION_OUTLINE_GEOJSON,
} from '../corridors';
import replaySnapshotsRaw from '../replaySnapshots.json';

const replaySnapshots = replaySnapshotsRaw as unknown as ReplaySnapshotsData;

function assertLngLatInEasternIndiaBounds(coord: number[]): void {
  expect(coord).toHaveLength(2);
  const [lng, lat] = coord;
  expect(lng).toBeGreaterThanOrEqual(83.0);
  expect(lng).toBeLessThanOrEqual(93.0);
  expect(lat).toBeGreaterThanOrEqual(18.0);
  expect(lat).toBeLessThanOrEqual(28.0);
}

describe('Eastern India GeoJSON Corridors (src/data/corridors.ts)', () => {
  it('defines CORRIDOR_METADATA for NH-16, NH-19, and NH-12-27', () => {
    const ids: PresetCorridorId[] = ['NH-16', 'NH-19', 'NH-12-27'];
    for (const id of ids) {
      expect(CORRIDOR_METADATA[id]).toBeDefined();
      expect(CORRIDOR_METADATA[id].id).toBe(id);
      expect(CORRIDOR_METADATA[id].label.length).toBeGreaterThan(0);
      expect(CORRIDOR_METADATA[id].rttHighHours).toBeGreaterThan(0);
    }
    expect(CORRIDOR_METADATA['NH-16'].rttHighHours).toBe(18.0);
  });

  it('provides CORRIDOR_ROUTES_GEOJSON with strictly [lng, lat] coordinates for all 3 lanes + Ranchi spur', () => {
    expect(CORRIDOR_ROUTES_GEOJSON.type).toBe('FeatureCollection');
    expect(CORRIDOR_ROUTES_GEOJSON.features.length).toBeGreaterThanOrEqual(4);

    const corridorIds = new Set(
      CORRIDOR_ROUTES_GEOJSON.features.map((f) => f.properties?.corridorId),
    );
    expect(corridorIds).toEqual(new Set(['NH-16', 'NH-19', 'NH-12-27']));

    for (const feature of CORRIDOR_ROUTES_GEOJSON.features) {
      expect(feature.geometry.type).toBe('LineString');
      expect(feature.geometry.coordinates.length).toBeGreaterThanOrEqual(2);
      for (const coord of feature.geometry.coordinates) {
        assertLngLatInEasternIndiaBounds(coord);
      }
    }

    const ranchiSpur = CORRIDOR_ROUTES_GEOJSON.features.find((f) =>
      String(f.properties?.name ?? '').toLowerCase().includes('ranchi'),
    );
    expect(ranchiSpur).toBeDefined();
  });

  it('includes all required verified GDP CFAs and hospitals in GDP_COLD_ROOMS_GEOJSON', () => {
    expect(GDP_COLD_ROOMS_GEOJSON.type).toBe('FeatureCollection');
    const names = GDP_COLD_ROOMS_GEOJSON.features.map((f) =>
      String(f.properties?.name ?? ''),
    );

    for (const requiredName of [
      'Kolkata',
      'Cuttack Pharma CFA',
      'Bhubaneswar',
      'Patna',
      'Ranchi',
      'Siliguri',
      'Tata Medical Center Kolkata',
      'AHPGIC Cuttack',
    ]) {
      expect(names.some((name) => name.includes(requiredName))).toBe(true);
    }

    for (const feature of GDP_COLD_ROOMS_GEOJSON.features) {
      expect(feature.geometry.type).toBe('Point');
      assertLngLatInEasternIndiaBounds(feature.geometry.coordinates);
    }
  });

  it('includes Hooghly blacklisted potato cold stores with GDP violation copy', () => {
    expect(BLACKLISTED_POTATO_STORES_GEOJSON.type).toBe('FeatureCollection');
    expect(
      BLACKLISTED_POTATO_STORES_GEOJSON.features.length,
    ).toBeGreaterThanOrEqual(3);

    for (const feature of BLACKLISTED_POTATO_STORES_GEOJSON.features) {
      expect(feature.geometry.type).toBe('Point');
      const [lng, lat] = feature.geometry.coordinates;
      assertLngLatInEasternIndiaBounds([lng, lat]);
      expect(lng).toBeGreaterThanOrEqual(88.1);
      expect(lng).toBeLessThanOrEqual(88.3);
      expect(lat).toBeGreaterThanOrEqual(22.8);
      expect(lat).toBeLessThanOrEqual(22.9);

      const copy = JSON.stringify(feature.properties ?? {});
      expect(copy).toMatch(/2–4°C/);
      expect(copy).toMatch(/90–95% RH/);
      expect(copy).toMatch(/GDP violation/i);
    }
  });

  it('defines closed polygons for 4G dead zones, IMD hazards, and offline region outlines', () => {
    const polygonCollections = [
      FOUR_G_DEAD_ZONES_GEOJSON,
      IMD_HEAT_CYCLONE_GEOJSON,
      OFFLINE_REGION_OUTLINE_GEOJSON,
    ];

    for (const collection of polygonCollections) {
      expect(collection.type).toBe('FeatureCollection');
      expect(collection.features.length).toBeGreaterThanOrEqual(2);
      for (const feature of collection.features) {
        expect(feature.geometry.type).toBe('Polygon');
        for (const ring of feature.geometry.coordinates) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const coord of ring) {
            assertLngLatInEasternIndiaBounds(coord);
          }
        }
      }
    }

    const deadZoneText = JSON.stringify(FOUR_G_DEAD_ZONES_GEOJSON);
    expect(deadZoneText).toMatch(/Kandhamal/i);
    expect(deadZoneText).toMatch(/Koraput/i);
    expect(deadZoneText).toMatch(/1,789 villages without 4G/i);

    const hazardTypes = IMD_HEAT_CYCLONE_GEOJSON.features.map(
      (f) => f.properties?.hazardType,
    );
    expect(hazardTypes).toContain('heatwave');
    expect(hazardTypes).toContain('cyclone');
    const imdText = JSON.stringify(IMD_HEAT_CYCLONE_GEOJSON);
    expect(imdText).toContain('46.2°C Jharsuguda–Boudh–Bolangir Heat Belt');
    expect(imdText).toContain('NH-16 Bahuda River Cyclone Arnab Flood Zone');
  });

  it('defines OFFLINE_MAP_STYLE matching Mapbox style specification v8', () => {
    expect(OFFLINE_MAP_STYLE).toEqual({
      version: 8,
      name: 'BioShield East Offline',
      sources: {},
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': '#f1f5f9' },
        },
      ],
    });
  });
});

describe('Offline Replay Snapshots (src/data/replaySnapshots.json)', () => {
  it('provides exact KPIs and 5–6 Eastern India shipments covering SAFE, WARNING, and LOCKED', () => {
    expect(replaySnapshots.kpis).toEqual({
      activeShipments: 6,
      atRiskCount: 2,
      freezeTamperCount: 1,
      modeledLossPreventedLabel: '₹26.40L / mo',
      residualVsBlackBoxLabel: '₹26.40L residual loss vs. ₹93.59L black-box ML',
    });

    expect(replaySnapshots.shipments.length).toBeGreaterThanOrEqual(5);
    expect(replaySnapshots.shipments.length).toBeLessThanOrEqual(6);

    const statuses = new Set(replaySnapshots.shipments.map((s) => s.status));
    expect(statuses).toEqual(new Set(['SAFE', 'WARNING', 'LOCKED']));

    const ids = new Set(replaySnapshots.shipments.map((s) => s.id));
    for (const requiredId of [
      'SHP-NH16-001',
      'SHP-NH19-002',
      'SHP-NH12-003',
      'SHP-NH16-004',
      'SHP-NH19-005',
    ]) {
      expect(ids.has(requiredId)).toBe(true);
    }

    for (const shipment of replaySnapshots.shipments) {
      assertLngLatInEasternIndiaBounds(shipment.coordinates);
    }
  });

  it('includes required pre-dispatch evaluation keys, 5-tier holdover comparison, and IMD weather', () => {
    const blocked =
      replaySnapshots.preDispatch[
        'trastuzumab|NH-16|eps_conditioned_gel|daytime|valid'
      ];
    expect(blocked).toBeDefined();
    expect(blocked).toMatchObject({
      cleared: false,
      verdictTitle: 'DISPATCH BLOCKED',
      verdictDetail: '14.3h RTA < 18.0h Transit + 6.0h Buffer',
      rtaLowHours: 14.3,
      rttHighHours: 18.0,
      bufferHours: 6.0,
      nablLockActive: false,
    });

    const cleared =
      replaySnapshots.preDispatch['trastuzumab|NH-16|vip_pcm_5c|daytime|valid'];
    expect(cleared).toBeDefined();
    expect(cleared).toMatchObject({
      cleared: true,
      verdictTitle: 'CLEARED FOR DISPATCH',
      rtaLowHours: 59.6,
      rttHighHours: 18.0,
      bufferHours: 6.0,
    });

    expect(
      replaySnapshots.preDispatch[
        'trastuzumab|NH-16|eps_conditioned_gel|overnight|valid'
      ],
    ).toBeDefined();
    expect(
      replaySnapshots.preDispatch[
        'trastuzumab|NH-16|vip_pcm_5c|overnight|valid'
      ],
    ).toBeDefined();

    expect(blocked.weather).toMatchObject({
      peakAmbientC: 46.2,
      shortwaveIrradianceWm2: 942,
      imdAlertFlag: 'IMD Red Heat Alert: Jharsuguda–Bolangir & NH-16 Coastal',
    });

    const expectedTiers: PackagingTierId[] = [
      'eps_unconditioned_ice',
      'eps_conditioned_gel',
      'pu_pcm_5c',
      'vip_pcm_5c',
      'active_reefer_14ft',
    ];
    expect(blocked.holdoverComparison).toHaveLength(5);
    expect(blocked.holdoverComparison.map((r) => r.tierId)).toEqual(
      expectedTiers,
    );

    for (const row of blocked.holdoverComparison) {
      expect(row.collapsePct).toBeGreaterThanOrEqual(34.5);
      expect(row.collapsePct).toBeLessThanOrEqual(38.4);
    }

    const vipRow = blocked.holdoverComparison.find(
      (r) => r.tierId === 'vip_pcm_5c',
    );
    expect(vipRow?.easternIndia52CHours).toBe(59.6);
    expect(vipRow?.ista35CHours).toBeCloseTo(91.0, 0);
  });

  it('provides shipmentDetails with telemetry, anti-tamper, multilingual driver alerts, and ACI data', () => {
    const primary = replaySnapshots.shipmentDetails['SHP-NH16-001'];
    expect(primary).toBeDefined();
    expect(primary.telemetrySeries.length).toBeGreaterThanOrEqual(12);
    expect(primary.telemetrySeries.length).toBeLessThanOrEqual(16);

    expect(primary.antiTamper.compressorCurrentA).toBe(11.2);
    expect(primary.antiTamper.offlineFlashSynced).toBe(142);
    expect(primary.antiTamper.offlineFlashTotal).toBe(142);
    expect(primary.antiTamper.offlineFlashGaps).toBe(0);

    expect(primary.driverAlert.nearestGdpHub).toBe('Cuttack Pharma CFA');
    expect(primary.driverAlert.distanceKm).toBe(18);
    expect(primary.driverAlert.excludedWarning).toMatch(/potato/i);
    expect(primary.driverAlert.messages.odia.length).toBeGreaterThan(10);
    expect(primary.driverAlert.messages.bengali.length).toBeGreaterThan(10);
    expect(primary.driverAlert.messages.hindi.length).toBeGreaterThan(10);

    expect(primary.aci.staticSplitConformalPct).toBe(54.0);
    expect(primary.aci.aciCoveragePct).toBe(89.3);
    expect(primary.aci.gamma).toBe(0.03);
  });

  it('keeps every shipmentDetails entry consistent with its own ShipmentSummary corridor, temps, and RTA interval', () => {
    for (const summary of replaySnapshots.shipments) {
      const detail = replaySnapshots.shipmentDetails[summary.id];
      expect(detail).toBeDefined();
      expect(detail.summary).toEqual(summary);

      const [rtaLow, rtaHigh] = detail.aci.rtaIntervalHours;
      if (summary.freezeLocked) {
        expect([rtaLow, rtaHigh]).toEqual([0, 0]);
      } else {
        expect(rtaLow).toBeLessThanOrEqual(summary.rtaLowHours);
        expect(rtaHigh).toBeGreaterThanOrEqual(summary.rtaLowHours);
      }

      const lastPoint =
        detail.telemetrySeries[detail.telemetrySeries.length - 1];
      expect(lastPoint.glycolCoreC).toBeCloseTo(summary.coreTempC, 1);
      expect(lastPoint.evapAirC).toBeCloseTo(summary.airTempC, 1);

      const bannerText = `${detail.opsBanner?.title ?? ''} ${detail.opsBanner?.detail ?? ''}`;
      if (summary.corridorId === 'NH-19') {
        expect(bannerText).not.toMatch(/NH-16|Cuttack/i);
        expect(detail.driverAlert.nearestGdpHub).toMatch(
          /Patna Pharma CFA|Ranchi Pharma CFA/,
        );
        expect(detail.driverAlert.nearestGdpHub).not.toMatch(/Cuttack/i);
        expect(detail.driverAlert.messages.odia).not.toMatch(/କଟକ/);
        expect(detail.driverAlert.messages.bengali).not.toMatch(/কটক/);
        expect(detail.driverAlert.messages.hindi).not.toMatch(/कटक/);
      } else if (summary.corridorId === 'NH-12-27') {
        expect(bannerText).not.toMatch(/NH-16|Cuttack/i);
        expect(detail.driverAlert.nearestGdpHub).toBe('Siliguri Pharma CFA');
        expect(detail.driverAlert.messages.odia).not.toMatch(/କଟକ/);
        expect(detail.driverAlert.messages.bengali).not.toMatch(/কটক/);
        expect(detail.driverAlert.messages.hindi).not.toMatch(/कटक/);
      } else {
        expect(detail.driverAlert.nearestGdpHub).toBe('Cuttack Pharma CFA');
      }
    }
  });

  it('includes all 5 stress test scenarios with exact physics & ACI telemetry values', () => {
    const scenarios =
      replaySnapshots.stressTests['SHP-NH16-001'] ??
      replaySnapshots.stressTests.default;
    expect(scenarios).toBeDefined();

    const requiredScenarios: StressScenarioId[] = [
      'reset',
      'door_open',
      'compressor_kill',
      'ice_pack_freeze',
      'heatwave_shift',
    ];
    for (const s of requiredScenarios) {
      expect(scenarios[s]).toBeDefined();
    }

    const doorOpen = scenarios.door_open;
    expect(doorOpen.opsBanner?.title).toBe(
      'OPS ALERT: Close Door (Core Alarm Suppressed)',
    );
    expect(doorOpen.antiTamper?.doorLightState).toBe('OPEN / LIGHT');
    const maxEvap = Math.max(
      ...(doorOpen.telemetrySeries ?? []).map((p) => p.evapAirC),
    );
    const maxCore = Math.max(
      ...(doorOpen.telemetrySeries ?? []).map((p) => p.glycolCoreC),
    );
    expect(maxEvap).toBeCloseTo(19.03, 2);
    expect(maxCore).toBeCloseTo(4.99, 2);

    const compKill = scenarios.compressor_kill;
    expect(compKill.antiTamper?.compressorCurrentA).toBe(0.0);
    expect(compKill.antiTamper?.physicsResidualCPerHr).toBe(12.0);
    expect(compKill.driverAlert?.nearestGdpHub).toBe('Cuttack Pharma CFA');

    const freeze = scenarios.ice_pack_freeze;
    expect(freeze.hardFreezeLockout).toBe(true);
    expect(freeze.uspMktC).toBe(4.58);
    expect(freeze.uspMktPass).toBe(true);
    expect(freeze.opsBanner?.severity).toBe('crimson');
    expect(freeze.opsBanner?.title).toContain(
      'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE',
    );
    const minCore = Math.min(
      ...(freeze.telemetrySeries ?? []).map((p) => p.glycolCoreC),
    );
    expect(minCore).toBe(-2.5);

    const heatwave = scenarios.heatwave_shift;
    expect(heatwave.aci?.staticSplitConformalPct).toBe(54.0);
    expect(heatwave.aci?.aciCoveragePct).toBe(89.3);
    expect(heatwave.aci?.rtaIntervalHours).toEqual([11.4, 17.8]);
  });

  it('provides QA queue lanes with linked 64-char SHA-256 hash chains', () => {
    const zeroTouch = replaySnapshots.qaQueue.filter(
      (d) => d.lane === 'ZERO_TOUCH_RELEASED',
    );
    const quarantine = replaySnapshots.qaQueue.filter(
      (d) => d.lane === 'MANDATORY_QUARANTINE_HOLD',
    );

    expect(zeroTouch.length).toBeGreaterThanOrEqual(2);
    expect(quarantine.length).toBeGreaterThanOrEqual(2);

    const lsfoWarm = quarantine.find((d) => d.lsfoEligible);
    expect(lsfoWarm).toBeDefined();
    expect(lsfoWarm?.lsfoRoutingText).toMatch(/Tata Medical Center Kolkata/i);

    const freezeReject = quarantine.find((d) => d.freezeLocked);
    expect(freezeReject).toBeDefined();
    expect(freezeReject?.lsfoEligible).toBe(false);
    expect(freezeReject?.lsfoRoutingText).toContain(
      'IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)',
    );

    const hex64 = /^[0-9a-f]{64}$/;
    for (const dossier of replaySnapshots.qaQueue) {
      expect(dossier.hashChain.length).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < dossier.hashChain.length; i += 1) {
        const row = dossier.hashChain[i];
        expect(row.prevHash).toMatch(hex64);
        expect(row.sha256Hash).toMatch(hex64);
        if (i > 0) {
          expect(row.prevHash).toBe(dossier.hashChain[i - 1].sha256Hash);
        }
      }
    }
  });

  it('provides all 4 unit economics tiers and alert fatigue metrics', () => {
    expect(replaySnapshots.unitEconomics.tiers).toHaveLength(4);
    const tierTitles = replaySnapshots.unitEconomics.tiers.map((t) => t.title);
    expect(tierTitles).toEqual([
      'Tier 1: Oncology mAbs',
      'Tier 2: Specialty Parcels',
      'Tier 3: Insulin/EPO',
      'Tier 4: Public UIP Vaccines',
    ]);

    expect(replaySnapshots.unitEconomics.alertFatigue).toHaveLength(2);
    const [naive, physics] = replaySnapshots.unitEconomics.alertFatigue;
    expect(naive.alertsPerMonth).toBe(386);
    expect(naive.falseRateOrPrecision).toContain('85.2%');
    expect(physics.alertsPerMonth).toBe(83);
    expect(physics.falseRateOrPrecision).toContain('66.2%');
    expect(physics.reductionNote).toContain('78.5%');
  });
});

interface NodeFsLike {
  existsSync(filePath: string): boolean;
  readFileSync(filePath: string, encoding: 'latin1'): string;
}

describe('ALCOA+ Sample PDF (public/sample_alcoa_report.pdf)', () => {
  it('exists as a valid %PDF-1.4 document with xref offsets and readable ALCOA+ title', () => {
    const nodeProcess = (
      globalThis as unknown as {
        process: {
          cwd(): string;
          getBuiltinModule(name: string): NodeFsLike;
        };
      }
    ).process;
    const fs = nodeProcess.getBuiltinModule('node:fs');
    const pdfPath = `${nodeProcess.cwd()}/public/sample_alcoa_report.pdf`;
    expect(fs.existsSync(pdfPath)).toBe(true);

    const content = fs.readFileSync(pdfPath, 'latin1');
    expect(content.startsWith('%PDF-1.4')).toBe(true);
    expect(content.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(content).toContain(
      'TX-BPH-02 BioShield East - ALCOA+ Cold Chain GxP Audit Report (Replay Snapshot)',
    );
    expect(content).toContain('xref');
    expect(content).toContain('trailer');
    expect(content).toContain('startxref');

    const startXrefMatch = content.match(/startxref\s+(\d+)\s+%%EOF/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch?.[1]);
    expect(content.slice(xrefOffset, xrefOffset + 4)).toBe('xref');
  });
});
