import type { CalculationAssumptions, PackageRule, SizingRule } from '../types';

// Migrated from V10_Solar PV Excel Calculator.xlsx, System Sizing Calculator!D25.
// These are safe local fallbacks. Published Supabase formula/pricing versions override them.
export const DEFAULT_SIZING_RULES: SizingRule[] = [
  [3000, 3], [4000, 3.5], [6000, 5], [8000, 6], [10000, 8],
  [12000, 10], [15000, 12], [18000, 15], [20000, 16], [22000, 18],
  [25000, 20], [30000, 24], [35000, 25], [40000, 30], [45000, 32],
  [50000, 35], [55000, 36], [60000, 40], [65000, 45], [70000, 50],
  [75000, 55], [80000, 60], [85000, 65], [90000, 66], [100000, 70],
  [110000, 80], [120000, 90], [135000, 100],
].map(([max, kw], index) => ({
  id: `excel-sizing-${index + 1}`,
  maxMonthlyBillExclusive: max,
  recommendedKw: kw,
  source: 'V10 System Sizing Calculator!D25',
}));

// Verified package values from the current proposal app and its workbook-aligned commits.
export const DEFAULT_PACKAGE_RULES: PackageRule[] = [
  {
    systemKw: 3, systemType: 'hybrid', panelCount: 5, panelWattage: 630,
    inverterModel: 'SOLIS S6-EH1P5K-L-PLUS', inverterRatingKw: 5,
    batteryModel: 'FOX ESS 5.76kWh Battery (100Ah) IP65', price: 323590.39,
    verified: true, source: 'Verified Solar Solutions 3 kW hybrid package',
  },
  {
    systemKw: 6, systemType: 'hybrid', panelCount: 10, panelWattage: 630,
    inverterModel: 'SOLIS S6-EH1P6K-L-PLUS', inverterRatingKw: 6,
    batteryModel: 'Pylontech FIDUS 16 kWh 51.2V FB-L', price: 469608.89,
    verified: true, source: 'Verified Solar Solutions 6 kW hybrid package',
  },
  {
    systemKw: 10, systemType: 'hybrid', panelCount: 16, panelWattage: 630,
    inverterModel: 'SOLIS S6-EH1P10K-L-PLUS', inverterRatingKw: 10,
    batteryModel: 'Pylontech FIDUS 16 kWh 51.2V FB-L', price: 593876.66,
    verified: true, source: 'Verified Solar Solutions 10 kW hybrid package',
  },
  ...([3, 6, 10] as const).map((kw) => ({
    systemKw: kw,
    systemType: 'ongrid' as const,
    panelCount: Math.ceil((kw * 1000) / 630),
    panelWattage: 630,
    inverterModel: kw === 3 ? 'Goodwe 3kW Grid-Tied' : kw === 6 ? 'Goodwe 6kW Grid-Tied' : 'Skyworth 10kW On-Grid',
    inverterRatingKw: kw,
    batteryModel: null,
    price: kw * 27000,
    verified: false,
    source: 'V10 System Sizing Calculator!D36 (₱27/W assumed on-grid material cost)',
  })),
];

export const DEFAULT_ASSUMPTIONS: CalculationAssumptions = {
  capacityFactor: 0.8,
  peakSunHours: 4,
  daysPerMonth: 30,
  formulaVersion: 'excel-sizing-v1',
  pricingVersion: 'verified-packages-v1',
};
