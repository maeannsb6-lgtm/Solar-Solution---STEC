import { DEFAULT_ASSUMPTIONS, DEFAULT_PACKAGE_RULES, DEFAULT_SIZING_RULES } from '../data/defaultRules';
import type { CalculationAssumptions, CalculationResult, EnergyProfile, PackageRule, SizingRule, SystemConfiguration } from '../types';

const round = (value: number, decimals = 2) => Number(value.toFixed(decimals));

export function averagePositive(values: number[]): number {
  const valid = values.filter((value) => Number.isFinite(value) && value > 0);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
}

export function recommendSystemKw(averageMonthlyBill: number, rules: SizingRule[] = DEFAULT_SIZING_RULES): number | null {
  if (!Number.isFinite(averageMonthlyBill) || averageMonthlyBill <= 0) return null;
  return [...rules]
    .sort((a, b) => a.maxMonthlyBillExclusive - b.maxMonthlyBillExclusive)
    .find((rule) => averageMonthlyBill < rule.maxMonthlyBillExclusive)?.recommendedKw ?? null;
}

function findPackage(kw: number, configuration: SystemConfiguration, packages: PackageRule[]): PackageRule | null {
  return packages.find((pkg) => pkg.systemKw === kw && pkg.systemType === configuration.systemType) ?? null;
}

export function calculateSolarProject(
  energy: EnergyProfile,
  configuration: SystemConfiguration,
  rules: SizingRule[] = DEFAULT_SIZING_RULES,
  packages: PackageRule[] = DEFAULT_PACKAGE_RULES,
  assumptions: CalculationAssumptions = DEFAULT_ASSUMPTIONS,
): CalculationResult {
  const averageMonthlyBill = averagePositive(energy.monthlyBills);
  const monthlyConsumptionKwh = energy.monthlyConsumptionKwh && energy.monthlyConsumptionKwh > 0
    ? energy.monthlyConsumptionKwh
    : energy.electricityRate > 0 ? averageMonthlyBill / energy.electricityRate : 0;
  const recommendedSystemKw = recommendSystemKw(averageMonthlyBill, rules);
  const pkg = recommendedSystemKw ? findPackage(recommendedSystemKw, configuration, packages) : null;
  const panelWattage = pkg?.panelWattage ?? 630;
  const panelCount = recommendedSystemKw ? pkg?.panelCount ?? Math.ceil((recommendedSystemKw * 1000) / panelWattage) : null;
  const designCapacityKwp = panelCount ? (panelCount * panelWattage) / 1000 : null;
  const estimatedMonthlyGenerationKwh = recommendedSystemKw
    ? recommendedSystemKw * assumptions.capacityFactor * assumptions.peakSunHours * assumptions.daysPerMonth
    : 0;
  const usableGeneration = Math.min(estimatedMonthlyGenerationKwh, monthlyConsumptionKwh || estimatedMonthlyGenerationKwh);
  const estimatedMonthlySavings = usableGeneration * Math.max(energy.electricityRate, 0);
  const estimatedAfterSolarBill = Math.max(averageMonthlyBill - estimatedMonthlySavings, 0);
  const offsetPercent = monthlyConsumptionKwh > 0 ? Math.min(100, (usableGeneration / monthlyConsumptionKwh) * 100) : 0;

  return {
    averageMonthlyBill: round(averageMonthlyBill),
    monthlyConsumptionKwh: round(monthlyConsumptionKwh),
    recommendedSystemKw,
    needsEngineeringReview: recommendedSystemKw === null || pkg === null || !pkg.verified,
    panelCount,
    panelWattage,
    designCapacityKwp: designCapacityKwp ? round(designCapacityKwp, 3) : null,
    inverterModel: pkg?.inverterModel ?? null,
    batteryModel: configuration.batteryRequired ? pkg?.batteryModel ?? null : null,
    estimatedMonthlyGenerationKwh: round(estimatedMonthlyGenerationKwh),
    estimatedMonthlySavings: round(estimatedMonthlySavings),
    estimatedAnnualSavings: round(estimatedMonthlySavings * 12),
    estimatedAfterSolarBill: round(estimatedAfterSolarBill),
    offsetPercent: round(offsetPercent, 1),
    systemPrice: pkg?.price ?? null,
    formulaVersion: assumptions.formulaVersion,
    pricingVersion: assumptions.pricingVersion,
    assumptions,
  };
}

export function buildDynamicDisclaimer(energy: EnergyProfile, result: CalculationResult): string {
  const rate = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(energy.electricityRate);
  const kw = result.recommendedSystemKw ?? 'an engineer-reviewed';
  return `Based on the current electricity rate of ${rate}/kWh and the client's reported monthly consumption of ${result.monthlyConsumptionKwh.toLocaleString()} kWh, this estimate assumes full utilization of the recommended ${kw} kW solar system. Actual savings and bills may vary with consumption, rate changes, weather, shading, installation conditions, system performance, and actual solar utilization.`;
}
