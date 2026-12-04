import { describe, expect, it } from 'vitest';
import type { BiologicId, BiologicProfile } from '../../api/types';
import {
  BIOLOGIC_LIST,
  BIOLOGICS,
  getBiologicProfile,
  resolveBiologicProfileSafe,
} from '../biologics';

const EXPECTED_IDS: BiologicId[] = [
  'adalimumab',
  'trastuzumab',
  'rituximab',
  'pegfilgrastim',
  'epo',
  'insulin_glargine',
  'uip_vaccine',
];

describe('Biologics molecule state machine (src/data/biologics.ts)', () => {
  it('defines all 7 required biologics in BIOLOGICS and BIOLOGIC_LIST', () => {
    expect(Object.keys(BIOLOGICS)).toEqual(EXPECTED_IDS);
    expect(BIOLOGIC_LIST).toHaveLength(7);
    expect(BIOLOGIC_LIST.map((item) => item.id)).toEqual(EXPECTED_IDS);

    for (const profile of BIOLOGIC_LIST) {
      expect(BIOLOGICS[profile.id]).toEqual(profile);
      expect(profile.nominalRangeC).toEqual([2, 8]);
      expect(profile.biologicClass.trim().length).toBeGreaterThan(0);
      expect(profile.torBudgetHours).toBeGreaterThan(0);
      expect(profile.nonThermalFlags.length).toBeGreaterThan(0);
    }
  });

  it('stores exact freeze thresholds, TOR envelopes, and non-thermal flags for all 7 biologics', () => {
    const expectedSpecs: Record<
      BiologicId,
      Pick<
        BiologicProfile,
        | 'name'
        | 'freezeLockoutLabel'
        | 'freezeThresholdC'
        | 'validatedTorEnvelope'
        | 'nonThermalFlags'
        | 'lsfoEligibleWarm'
      >
    > = {
      adalimumab: {
        name: 'Adalimumab',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: 'Single period up to 14 days ≤ 25°C',
        nonThermalFlags: ['Light-sensitive', 'Agitation-sensitive'],
        lsfoEligibleWarm: true,
      },
      trastuzumab: {
        name: 'Trastuzumab',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: 'Reconstituted single-dose ≤ 24h at 2–8°C',
        nonThermalFlags: ['Avoid shaking (foaming/aggregation)'],
        lsfoEligibleWarm: false,
      },
      rituximab: {
        name: 'Rituximab',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: 'Diluted bags 24h at 2–8°C + 24h RT',
        nonThermalFlags: ['Severe shear/agitation particulate risk'],
        lsfoEligibleWarm: true,
      },
      pegfilgrastim: {
        name: 'Pegfilgrastim',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: '48–72h at 20–25°C (brand-specific)',
        nonThermalFlags: ['Do not shake', 'Protect from light'],
        lsfoEligibleWarm: true,
      },
      epo: {
        name: 'Epoetin Alfa (EPO)',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: '72h (3 days) at ≤ 25°C',
        nonThermalFlags: ['Extreme shake sensitivity', 'PRCA risk'],
        lsfoEligibleWarm: true,
      },
      insulin_glargine: {
        name: 'Insulin Glargine',
        freezeLockoutLabel: '< 0°C',
        freezeThresholdC: 0,
        validatedTorEnvelope: 'In-use up to 28 days at 15–30°C (discard > 37°C)',
        nonThermalFlags: ['Direct sunlight / hot cabin hydrolysis'],
        lsfoEligibleWarm: true,
      },
      uip_vaccine: {
        name: 'Public UIP Vaccines',
        freezeLockoutLabel: '-0.5°C (HepB) / -3°C',
        freezeThresholdC: -0.5,
        validatedTorEnvelope: 'WHO VVM2 / VVM7 / VVM14 / VVM30',
        nonThermalFlags: ['VVMs do NOT detect freezing', 'Light-sensitive'],
        lsfoEligibleWarm: true,
      },
    };

    for (const id of EXPECTED_IDS) {
      expect(BIOLOGICS[id]).toMatchObject(expectedSpecs[id]);
    }
  });

  it('retrieves biologic profiles via getBiologicProfile and rejects unknown ids', () => {
    expect(getBiologicProfile('trastuzumab')).toBe(BIOLOGICS.trastuzumab);
    expect(getBiologicProfile('uip_vaccine').freezeThresholdC).toBe(-0.5);
    expect(() => getBiologicProfile('unknown_id' as BiologicId)).toThrow(
      /Unknown biologic ID/i,
    );

    const bev = resolveBiologicProfileSafe('bevacizumab');
    expect(bev.id).toBe('bevacizumab');
    expect(bev.torBudgetHours).toBe(0);
    expect(bev.lsfoEligibleWarm).toBe(false);
  });
});
