import type { BiologicId, BiologicProfile } from '../api/types';

/**
 * Canonical 7-biologic molecule state machine specifying nominal storage ranges,
 * irreversible freeze lockout thresholds, validated Time-Out-of-Refrigeration (TOR)
 * envelopes, and non-thermal degradation flags for Eastern India cold-chain triage.
 */
export const BIOLOGICS: Record<BiologicId, BiologicProfile> = {
  adalimumab: {
    id: 'adalimumab',
    name: 'Adalimumab',
    biologicClass: 'Anti-TNFα Monoclonal Antibody',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: 'Single period up to 14 days ≤ 25°C',
    torBudgetHours: 336,
    nonThermalFlags: ['Light-sensitive', 'Agitation-sensitive'],
    lsfoEligibleWarm: true,
  },
  trastuzumab: {
    id: 'trastuzumab',
    name: 'Trastuzumab',
    biologicClass: 'HER2-Targeted Monoclonal Antibody',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: 'Reconstituted single-dose ≤ 24h at 2–8°C',
    torBudgetHours: 24,
    nonThermalFlags: ['Avoid shaking (foaming/aggregation)'],
    lsfoEligibleWarm: false,
  },
  rituximab: {
    id: 'rituximab',
    name: 'Rituximab',
    biologicClass: 'Anti-CD20 Chimeric Monoclonal Antibody',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: 'Diluted bags 24h at 2–8°C + 24h RT',
    torBudgetHours: 24,
    nonThermalFlags: ['Severe shear/agitation particulate risk'],
    lsfoEligibleWarm: true,
  },
  pegfilgrastim: {
    id: 'pegfilgrastim',
    name: 'Pegfilgrastim',
    biologicClass: 'PEGylated G-CSF Biologic',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: '48–72h at 20–25°C (brand-specific)',
    torBudgetHours: 48,
    nonThermalFlags: ['Do not shake', 'Protect from light'],
    lsfoEligibleWarm: true,
  },
  epo: {
    id: 'epo',
    name: 'Epoetin Alfa (EPO)',
    biologicClass: 'Recombinant Erythropoietin',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: '72h (3 days) at ≤ 25°C',
    torBudgetHours: 72,
    nonThermalFlags: ['Extreme shake sensitivity', 'PRCA risk'],
    lsfoEligibleWarm: true,
  },
  insulin_glargine: {
    id: 'insulin_glargine',
    name: 'Insulin Glargine',
    biologicClass: 'Long-Acting Basal Insulin Analogue',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: 'In-use up to 28 days at 15–30°C (discard > 37°C)',
    torBudgetHours: 672,
    nonThermalFlags: ['Direct sunlight / hot cabin hydrolysis'],
    lsfoEligibleWarm: true,
  },
  uip_vaccine: {
    id: 'uip_vaccine',
    name: 'Public UIP Vaccines',
    biologicClass: 'Freeze-Sensitive Adjuvanted UIP Vaccines',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '-0.5°C (HepB) / -3°C',
    freezeThresholdC: -0.5,
    validatedTorEnvelope: 'WHO VVM2 / VVM7 / VVM14 / VVM30',
    torBudgetHours: 48,
    nonThermalFlags: ['VVMs do NOT detect freezing', 'Light-sensitive'],
    lsfoEligibleWarm: true,
  },
};

/** Ordered array of all 7 biologic profiles for selector dropdowns and tables. */
export const BIOLOGIC_LIST: BiologicProfile[] = [
  BIOLOGICS.adalimumab,
  BIOLOGICS.trastuzumab,
  BIOLOGICS.rituximab,
  BIOLOGICS.pegfilgrastim,
  BIOLOGICS.epo,
  BIOLOGICS.insulin_glargine,
  BIOLOGICS.uip_vaccine,
];

/**
 * Look up a canonical biologic stability profile by its typed identifier.
 * Throws if an unrecognised identifier is supplied at runtime.
 */
export function getBiologicProfile(id: BiologicId): BiologicProfile {
  const profile = BIOLOGICS[id];
  if (!profile) {
    throw new Error(`Unknown biologic ID: ${String(id)}`);
  }
  return profile;
}

const EXTRA_BIOLOGIC_PROFILES: Record<string, BiologicProfile> = {
  bevacizumab: {
    id: 'bevacizumab' as BiologicId,
    name: 'Bevacizumab',
    biologicClass: 'Anti-VEGF Monoclonal Antibody',
    nominalRangeC: [2, 8],
    freezeLockoutLabel: '< 0°C',
    freezeThresholdC: 0,
    validatedTorEnvelope: 'Strict 2–8°C — Do not assume RT allowance for unopened vials',
    torBudgetHours: 0,
    nonThermalFlags: ['Avoid freezing', 'Protect from light', 'Avoid shaking'],
    lsfoEligibleWarm: false,
  },
};

/**
 * Runtime-safe lookup supporting additional backend-registered molecules (e.g., Bevacizumab)
 * and returning a conservative 2-8C biologic fallback instead of throwing during UI rendering.
 */
export function resolveBiologicProfileSafe(id: string): BiologicProfile {
  const normalized = id.trim().toLowerCase() as BiologicId;
  if (BIOLOGICS[normalized]) {
    return BIOLOGICS[normalized];
  }
  if (EXTRA_BIOLOGIC_PROFILES[normalized]) {
    return EXTRA_BIOLOGIC_PROFILES[normalized];
  }
  return {
    ...BIOLOGICS.trastuzumab,
    name: id || 'Biologic Consignment',
  };
}
