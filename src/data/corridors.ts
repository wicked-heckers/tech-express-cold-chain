import type {
  FeatureCollection,
  LineString,
  Point,
  Polygon,
} from 'geojson';
import type { StyleSpecification } from 'mapbox-gl';
import type { CorridorId, PresetCorridorId } from '../api/types';

/** Operational metadata and transit baselines for Eastern India biologic corridors. */
export interface CorridorMetadata {
  id: PresetCorridorId;
  label: string;
  routeName: string;
  laneCode: string;
  baselineTransitHours: number;
  rttHighHours: number;
  peakAmbientC: number;
  waypoints: string[];
  color: string;
}

/** Corridor metadata and transit time baselines keyed by `PresetCorridorId`. */
export const CORRIDOR_METADATA: Record<PresetCorridorId, CorridorMetadata> = {
  'NH-16': {
    id: 'NH-16',
    label: 'NH-16 Coastal (Kolkata → Bhubaneswar → Berhampur)',
    routeName: 'Kolkata – Balasore – Cuttack – Bhubaneswar – Berhampur',
    laneCode: 'Lane A',
    baselineTransitHours: 14.0,
    rttHighHours: 18.0,
    peakAmbientC: 46.2,
    waypoints: ['Kolkata', 'Balasore', 'Cuttack', 'Bhubaneswar', 'Berhampur'],
    color: '#0284c7',
  },
  'NH-19': {
    id: 'NH-19',
    label: 'NH-19 Chota Nagpur (Kolkata → Dhanbad → Gaya → Patna / Ranchi)',
    routeName: 'Kolkata – Dhanbad – Gaya – Patna (+ Ranchi Spur)',
    laneCode: 'Lane B',
    baselineTransitHours: 13.5,
    rttHighHours: 16.5,
    peakAmbientC: 44.8,
    waypoints: ['Kolkata', 'Dhanbad', 'Gaya', 'Patna', 'Ranchi'],
    color: '#0f766e',
  },
  'NH-12-27': {
    id: 'NH-12-27',
    label: 'NH-12 / NH-27 Northeast (Kolkata → Siliguri → Guwahati)',
    routeName: 'Kolkata – Malda – Kishanganj – Siliguri – Guwahati',
    laneCode: 'Lane C',
    baselineTransitHours: 23.0,
    rttHighHours: 28.0,
    peakAmbientC: 41.5,
    waypoints: ['Kolkata', 'Malda', 'Kishanganj', 'Siliguri', 'Guwahati'],
    color: '#4f46e5',
  },
};

export interface CorridorRouteProperties {
  corridorId: CorridorId;
  lane: string;
  name: string;
  isSpur: boolean;
  rttHighHours: number;
  color: string;
}

/** GeoJSON LineStrings for NH-16, NH-19 (with Ranchi spur), and NH-12 / NH-27 in [lng, lat]. */
export const CORRIDOR_ROUTES_GEOJSON: FeatureCollection<
  LineString,
  CorridorRouteProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        corridorId: 'NH-16',
        lane: 'Lane A',
        name: 'NH-16 Main: Kolkata → Balasore → Cuttack → Bhubaneswar → Berhampur',
        isSpur: false,
        rttHighHours: 18.0,
        color: '#0284c7',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [88.3639, 22.5726],
          [86.9336, 21.4942],
          [85.883, 20.4625],
          [85.8245, 20.2961],
          [84.7941, 19.315],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        corridorId: 'NH-19',
        lane: 'Lane B',
        name: 'NH-19 Main: Kolkata → Dhanbad → Gaya → Patna',
        isSpur: false,
        rttHighHours: 16.5,
        color: '#0f766e',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [88.3639, 22.5726],
          [86.4304, 23.7957],
          [85.0002, 24.7914],
          [85.1376, 25.5941],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        corridorId: 'NH-19',
        lane: 'Lane B (Spur)',
        name: 'NH-19 Ranchi Spur: Dhanbad → Ranchi',
        isSpur: true,
        rttHighHours: 12.0,
        color: '#14b8a6',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [86.4304, 23.7957],
          [85.3096, 23.3441],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        corridorId: 'NH-12-27',
        lane: 'Lane C',
        name: 'NH-12 / NH-27 Main: Kolkata → Malda → Kishanganj → Siliguri → Guwahati',
        isSpur: false,
        rttHighHours: 28.0,
        color: '#4f46e5',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [88.3639, 22.5726],
          [88.1411, 25.0108],
          [87.945, 26.0972],
          [88.3953, 26.7271],
          [91.7362, 26.1445],
        ],
      },
    },
  ],
};

export interface GdpColdRoomProperties {
  id: string;
  name: string;
  city: string;
  facilityType: 'CFA' | 'HOSPITAL';
  corridorId: CorridorId;
  gdpCertified: boolean;
  tempRangeC: string;
  backupPower: string;
}

/** Verified GDP 2–8°C Pharmaceutical CFAs and Oncology Hospitals across Eastern India. */
export const GDP_COLD_ROOMS_GEOJSON: FeatureCollection<
  Point,
  GdpColdRoomProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-KOL',
        name: 'Kolkata Central Pharma CFA',
        city: 'Kolkata',
        facilityType: 'CFA',
        corridorId: 'NH-16',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Dual DG + NABL-Calibrated 2–8°C Walk-In',
      },
      geometry: { type: 'Point', coordinates: [88.3639, 22.5726] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-HOSP-TMC-KOL',
        name: 'Tata Medical Center Kolkata',
        city: 'Kolkata',
        facilityType: 'HOSPITAL',
        corridorId: 'NH-16',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Oncology Biologics LSFO Pharmacy Vault',
      },
      geometry: { type: 'Point', coordinates: [88.4789, 22.5806] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-CTC',
        name: 'Cuttack Pharma CFA',
        city: 'Cuttack',
        facilityType: 'CFA',
        corridorId: 'NH-16',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Verified GDP Rescue Hub + Backup Reefer Dock',
      },
      geometry: { type: 'Point', coordinates: [85.883, 20.4625] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-HOSP-AHPGIC-CTC',
        name: 'AHPGIC Cuttack',
        city: 'Cuttack',
        facilityType: 'HOSPITAL',
        corridorId: 'NH-16',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Regional Oncology Infusion Pharmacy (LSFO)',
      },
      geometry: { type: 'Point', coordinates: [85.8995, 20.4718] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-BBI',
        name: 'Bhubaneswar Biologics CFA',
        city: 'Bhubaneswar',
        facilityType: 'CFA',
        corridorId: 'NH-16',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'WHO-GDP Validated 2–8°C Cold Room',
      },
      geometry: { type: 'Point', coordinates: [85.8245, 20.2961] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-PAT',
        name: 'Patna Pharma CFA',
        city: 'Patna',
        facilityType: 'CFA',
        corridorId: 'NH-19',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Dual-Redundant Cold Vault (2–8°C)',
      },
      geometry: { type: 'Point', coordinates: [85.1376, 25.5941] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-IXR',
        name: 'Ranchi Pharma CFA',
        city: 'Ranchi',
        facilityType: 'CFA',
        corridorId: 'NH-19',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'Chota Nagpur Verified 2–8°C Rescue Depot',
      },
      geometry: { type: 'Point', coordinates: [85.3096, 23.3441] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'GDP-CFA-IXB',
        name: 'Siliguri Pharma CFA',
        city: 'Siliguri',
        facilityType: 'CFA',
        corridorId: 'NH-12-27',
        gdpCertified: true,
        tempRangeC: '2–8°C',
        backupPower: 'North Bengal & Assam Gateway GDP Cold Hub',
      },
      geometry: { type: 'Point', coordinates: [88.3953, 26.7271] },
    },
  ],
};

export interface BlacklistedPotatoStoreProperties {
  id: string;
  name: string;
  district: string;
  blacklisted: true;
  storageProfile: string;
  popupTitle: string;
  popupCopy: string;
}

/** Blacklisted Hooghly agricultural potato cold stores excluded from biologic rescue routing. */
export const BLACKLISTED_POTATO_STORES_GEOJSON: FeatureCollection<
  Point,
  BlacklistedPotatoStoreProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        id: 'BLK-HGL-SINGUR',
        name: 'Singur Agro Tuber Cold Store',
        district: 'Hooghly, West Bengal',
        blacklisted: true,
        storageProfile: '2–4°C, 90–95% RH',
        popupTitle: 'BLACKLISTED — Singur Agro Tuber Cold Store',
        popupCopy:
          'Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation. Ammonia drift, condensation, and lack of 21 CFR Part 11 mapping prohibit biologic diversion.',
      },
      geometry: { type: 'Point', coordinates: [88.2333, 22.8114] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'BLK-HGL-TARAKESWAR',
        name: 'Tarakeswar-Haripal Potato Cold Store Cluster',
        district: 'Hooghly, West Bengal',
        blacklisted: true,
        storageProfile: '2–4°C, 90–95% RH',
        popupTitle: 'BLACKLISTED — Tarakeswar-Haripal Potato Store',
        popupCopy:
          'Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation. High-humidity agricultural chamber poses freezing and cross-contamination risk for mAbs.',
      },
      geometry: { type: 'Point', coordinates: [88.116, 22.881] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'BLK-HGL-ARAMBAGH',
        name: 'Arambagh-Dhaniakhali Potato Cold Store',
        district: 'Hooghly, West Bengal',
        blacklisted: true,
        storageProfile: '2–4°C, 90–95% RH',
        popupTitle: 'BLACKLISTED — Arambagh-Dhaniakhali Tuber Store',
        popupCopy:
          'Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation. Excluded from BioShield East rescue routing; divert exclusively to verified GDP CFAs.',
      },
      geometry: { type: 'Point', coordinates: [88.148, 22.852] },
    },
    {
      type: 'Feature',
      properties: {
        id: 'BLK-HGL-KAMARKUNDU',
        name: 'Kamarkundu Cooperative Potato Store',
        district: 'Hooghly, West Bengal',
        blacklisted: true,
        storageProfile: '2–4°C, 90–95% RH',
        popupTitle: 'BLACKLISTED — Kamarkundu Potato Cold Store',
        popupCopy:
          'Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation. Unmapped thermal stratification and frequent power cycling violate CDSCO Schedule M / WHO GDP.',
      },
      geometry: { type: 'Point', coordinates: [88.192, 22.838] },
    },
  ],
};

export interface DeadZoneProperties {
  id: string;
  regionName: string;
  state: string;
  coverageNote: string;
  telemetryStrategy: string;
}

/** Odisha 4G cellular shadow polygons requiring edge flash buffering (0-gap sync). */
export const FOUR_G_DEAD_ZONES_GEOJSON: FeatureCollection<
  Polygon,
  DeadZoneProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        id: 'DZ-OD-KANDHAMAL',
        regionName: 'Kandhamal Telecom Shadow Belt',
        state: 'Odisha',
        coverageNote:
          'Part of Odisha’s 1,789 villages without 4G cellular connectivity.',
        telemetryStrategy:
          'Edge flash circular buffer stores signed 60s frames for zero-gap burst sync.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [84.02, 20.04],
            [84.54, 20.04],
            [84.54, 20.5],
            [84.02, 20.5],
            [84.02, 20.04],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        id: 'DZ-OD-KORAPUT-MALKANGIRI',
        regionName: 'Koraput–Malkangiri Southern Dead Zone',
        state: 'Odisha',
        coverageNote:
          'Southern Odisha corridor encompassing 1,789 villages without 4G coverage.',
        telemetryStrategy:
          'Local SHA-256 chain preserves ALCOA+ attribution during 4G outages.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [83.02, 18.32],
            [83.56, 18.32],
            [83.56, 19.02],
            [83.02, 19.02],
            [83.02, 18.32],
          ],
        ],
      },
    },
  ],
};

export interface ImdHazardProperties {
  id: string;
  name: string;
  hazardType: 'heatwave' | 'cyclone';
  severity: 'RED' | 'ORANGE';
  advisory: string;
}

/** Active IMD severe weather overlays affecting Eastern India transit corridors. */
export const IMD_HEAT_CYCLONE_GEOJSON: FeatureCollection<
  Polygon,
  ImdHazardProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        id: 'IMD-HEAT-JHARSUGUDA',
        name: '46.2°C Jharsuguda–Boudh–Bolangir Heat Belt',
        hazardType: 'heatwave',
        severity: 'RED',
        advisory:
          'IMD Red Heatwave Warning: 46.2°C ambient / 52°C van cabin roof sol-air load.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [83.35, 20.55],
            [84.48, 20.55],
            [84.48, 21.95],
            [83.35, 21.95],
            [83.35, 20.55],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        id: 'IMD-CYCLONE-BAHUDA',
        name: 'NH-16 Bahuda River Cyclone Arnab Flood Zone',
        hazardType: 'cyclone',
        severity: 'ORANGE',
        advisory:
          'NH-16 Ganjam–Berhampur inundation risk adding +4.0h upper-tail transit delay.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [84.52, 19.02],
            [85.08, 19.02],
            [85.08, 19.62],
            [84.52, 19.62],
            [84.52, 19.02],
          ],
        ],
      },
    },
  ],
};

export interface RegionOutlineProperties {
  state: string;
  code: string;
}

/** Simplified Eastern India state silhouette polygons for offline Mapbox base rendering. */
export const OFFLINE_REGION_OUTLINE_GEOJSON: FeatureCollection<
  Polygon,
  RegionOutlineProperties
> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { state: 'West Bengal', code: 'WB' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [86.1, 21.6],
            [89.1, 21.6],
            [89.4, 24.5],
            [88.9, 27.1],
            [87.9, 26.9],
            [86.7, 24.1],
            [86.1, 21.6],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { state: 'Odisha', code: 'OD' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [83.05, 18.2],
            [85.2, 19.0],
            [87.2, 21.4],
            [86.7, 22.3],
            [83.7, 22.2],
            [83.05, 20.1],
            [83.05, 18.2],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { state: 'Jharkhand', code: 'JH' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [83.6, 22.3],
            [86.8, 22.4],
            [87.6, 24.9],
            [84.0, 24.6],
            [83.6, 22.3],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { state: 'Bihar', code: 'BR' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [83.7, 24.6],
            [88.1, 25.0],
            [88.0, 26.6],
            [84.0, 27.3],
            [83.7, 24.6],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { state: 'Assam Corridor', code: 'AS' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [89.7, 25.5],
            [92.8, 25.8],
            [92.8, 27.3],
            [89.7, 26.9],
            [89.7, 25.5],
          ],
        ],
      },
    },
  ],
};

/** Offline Mapbox Style v8 fallback ensuring zero blank-tile failures in air-gapped replay mode. */
export const OFFLINE_MAP_STYLE: StyleSpecification = {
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
};
