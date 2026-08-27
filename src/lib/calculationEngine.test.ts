import { describe, expect, it } from 'vitest';
import { calculateSolarProject, recommendSystemKw } from './calculationEngine';
import type { EnergyProfile, SystemConfiguration } from '../types';

const configuration: SystemConfiguration = {
  systemType: 'hybrid', batteryRequired: true, backupPriority: 'essential', installationPreference: 'roof',
};

const energy = (bill: number): EnergyProfile => ({
  billLabels: ['Jan', 'Feb', 'Mar'], monthlyBills: [bill, bill, bill], electricityRate: 10,
  monthlyConsumptionKwh: null, loadUsage: 'Mixed / Both',
});

describe('Solar Solutions calculation engine', () => {
  it.each([
    [2999.99, 3], [3000, 3.5], [5999.99, 5], [6000, 6],
    [11999.99, 10], [135000, null],
  ])('maps average bill %s to %s kW', (bill, expected) => {
    expect(recommendSystemKw(bill)).toBe(expected);
  });

  it.each([
    [2500, 3, 5, 323590.39],
    [6000, 6, 10, 469608.89],
    [10000, 10, 16, 593876.66],
  ])('keeps one source of truth for verified %s bill case', (bill, kw, panels, price) => {
    const result = calculateSolarProject(energy(bill), configuration);
    expect(result.recommendedSystemKw).toBe(kw);
    expect(result.panelCount).toBe(panels);
    expect(result.systemPrice).toBe(price);
    expect(result.estimatedAfterSolarBill).toBeGreaterThanOrEqual(0);
    expect(result.formulaVersion).toBe('excel-sizing-v1');
  });

  it('does not produce a recommendation without valid energy data', () => {
    const result = calculateSolarProject(energy(0), configuration);
    expect(result.recommendedSystemKw).toBeNull();
    expect(result.systemPrice).toBeNull();
  });
});
