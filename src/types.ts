export type SystemType = 'hybrid' | 'ongrid';
export type ProjectStatus = 'draft' | 'ready' | 'proposal_generated';

export interface ClientInformation {
  name: string;
  email: string;
  phone: string;
  projectName: string;
  propertyType: 'Residential' | 'Commercial' | 'Industrial';
  location: string;
}

export interface EnergyProfile {
  billLabels: string[];
  monthlyBills: number[];
  electricityRate: number;
  monthlyConsumptionKwh: number | null;
  loadUsage: 'Daytime' | 'Nighttime' | 'Mixed / Both';
}

export interface TechnicalSiteInformation {
  status: 'pending' | 'completed' | 'skipped';
  floors: string;
  roofArea: string;
  roofType: string;
  roofAge: string;
  roofCondition: string;
  roofOrientation: string;
  shadingCondition: string;
  rafterSize: string;
  rafterSpacing: string;
  breakerAT: string;
  voltage: string;
  phase: string;
  breakerSpace: string;
  siteAccess: string;
  remarks: string;
}

export interface SystemConfiguration {
  systemType: SystemType;
  batteryRequired: boolean;
  backupPriority: 'essential' | 'whole-property' | 'none';
  installationPreference: 'roof' | 'ground' | 'engineer-review';
}

export interface SizingRule {
  id: string;
  maxMonthlyBillExclusive: number;
  recommendedKw: number;
  source: string;
}

export interface PackageRule {
  systemKw: number;
  systemType: SystemType;
  panelCount: number;
  panelWattage: number;
  inverterModel: string;
  inverterRatingKw: number;
  batteryModel: string | null;
  price: number;
  verified: boolean;
  source: string;
}

export interface CalculationAssumptions {
  capacityFactor: number;
  peakSunHours: number;
  daysPerMonth: number;
  formulaVersion: string;
  pricingVersion: string;
}

export interface CalculationResult {
  averageMonthlyBill: number;
  monthlyConsumptionKwh: number;
  recommendedSystemKw: number | null;
  needsEngineeringReview: boolean;
  panelCount: number | null;
  panelWattage: number;
  designCapacityKwp: number | null;
  inverterModel: string | null;
  batteryModel: string | null;
  estimatedMonthlyGenerationKwh: number;
  estimatedMonthlySavings: number;
  estimatedAnnualSavings: number;
  estimatedAfterSolarBill: number;
  offsetPercent: number;
  systemPrice: number | null;
  formulaVersion: string;
  pricingVersion: string;
  assumptions: CalculationAssumptions;
}

export interface ProposalSnapshot {
  projectId: string;
  client: ClientInformation;
  energy: EnergyProfile;
  technical: TechnicalSiteInformation;
  configuration: SystemConfiguration;
  calculation: CalculationResult;
  generatedAt: string;
}

export interface SolarProjectState {
  id: string;
  status: ProjectStatus;
  client: ClientInformation;
  energy: EnergyProfile;
  technical: TechnicalSiteInformation;
  configuration: SystemConfiguration;
  proposalSnapshot: ProposalSnapshot | null;
}

export interface ExtractedField {
  key: string;
  label: string;
  value: string | number;
  confidence: number;
  confirmed: boolean;
}
