import { DEFAULT_ASSUMPTIONS, DEFAULT_PACKAGE_RULES, DEFAULT_SIZING_RULES } from '../data/defaultRules';
import type { CalculationAssumptions, ExtractedField, PackageRule, SizingRule, SolarProjectState } from '../types';
import { isSupabaseConfigured, requireSupabase } from './supabase';

const LOCAL_KEY = 'stec-solar-project-v2';

export async function loadPublishedRules(): Promise<{ sizing: SizingRule[]; packages: PackageRule[]; assumptions: CalculationAssumptions }> {
  if (!isSupabaseConfigured) return { sizing: DEFAULT_SIZING_RULES, packages: DEFAULT_PACKAGE_RULES, assumptions: DEFAULT_ASSUMPTIONS };
  const db = requireSupabase();
  const [formulaResult, pricingResult] = await Promise.all([
    db.from('formula_rules').select('id,max_monthly_bill_exclusive,recommended_kw,source,formula_versions!inner(version_key)').eq('active', true).order('max_monthly_bill_exclusive'),
    db.from('pricing_rules').select('*').eq('active', true),
  ]);
  if (formulaResult.error) throw formulaResult.error;
  if (pricingResult.error) throw pricingResult.error;
  const sizing: SizingRule[] = formulaResult.data?.length ? formulaResult.data.map((row) => ({
    id: row.id,
    maxMonthlyBillExclusive: Number(row.max_monthly_bill_exclusive),
    recommendedKw: Number(row.recommended_kw),
    source: row.source,
  })) : DEFAULT_SIZING_RULES;
  const packages: PackageRule[] = pricingResult.data?.length ? pricingResult.data.map((row) => ({
    systemKw: Number(row.system_kw), systemType: row.system_type, panelCount: row.panel_count,
    panelWattage: row.panel_wattage, inverterModel: row.inverter_model,
    inverterRatingKw: Number(row.inverter_rating_kw), batteryModel: row.battery_model,
    price: Number(row.price), verified: row.verified, source: row.source,
  })) : DEFAULT_PACKAGE_RULES;
  const versionRelation = formulaResult.data?.[0]?.formula_versions as unknown as { version_key?: string } | Array<{ version_key?: string }> | undefined;
  const formulaVersion = Array.isArray(versionRelation) ? versionRelation[0]?.version_key : versionRelation?.version_key;
  return {
    sizing,
    packages,
    assumptions: {
      ...DEFAULT_ASSUMPTIONS,
      formulaVersion: formulaVersion || DEFAULT_ASSUMPTIONS.formulaVersion,
      pricingVersion: pricingResult.data?.[0]?.version_key || DEFAULT_ASSUMPTIONS.pricingVersion,
    },
  };
}

export async function loadProject(projectId: string): Promise<SolarProjectState | null> {
  if (!isSupabaseConfigured) {
    const raw = localStorage.getItem(`${LOCAL_KEY}:${projectId}`);
    return raw ? JSON.parse(raw) as SolarProjectState : null;
  }

  const db = requireSupabase();
  const { data: project, error } = await db
    .from('solar_projects')
    .select('id,status,client_information,energy_profiles(*),technical_site_information(*),system_configurations(*)')
    .eq('id', projectId)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  if (!project) return null;

  const energyRow = Array.isArray(project.energy_profiles) ? project.energy_profiles[0] : project.energy_profiles;
  const technicalRow = Array.isArray(project.technical_site_information) ? project.technical_site_information[0] : project.technical_site_information;
  const configurationRow = Array.isArray(project.system_configurations) ? project.system_configurations[0] : project.system_configurations;

  return {
    id: project.id,
    status: project.status,
    client: project.client_information,
    energy: energyRow?.data,
    technical: technicalRow?.data,
    configuration: configurationRow?.data,
    proposalSnapshot: null,
  } as SolarProjectState;
}

export async function saveProject(state: SolarProjectState): Promise<void> {
  if (!isSupabaseConfigured) {
    localStorage.setItem(`${LOCAL_KEY}:${state.id}`, JSON.stringify(state));
    return;
  }

  const db = requireSupabase();
  const { error: projectError } = await db.from('solar_projects').upsert({
    id: state.id,
    status: state.status,
    client_information: state.client,
    updated_at: new Date().toISOString(),
  });
  if (projectError) throw projectError;

  const rows = [
    db.from('energy_profiles').upsert({ project_id: state.id, data: state.energy }, { onConflict: 'project_id' }),
    db.from('technical_site_information').upsert({ project_id: state.id, data: state.technical, skipped: state.technical.status === 'skipped' }, { onConflict: 'project_id' }),
    db.from('system_configurations').upsert({ project_id: state.id, data: state.configuration }, { onConflict: 'project_id' }),
  ];
  const results = await Promise.all(rows);
  const firstError = results.find((result) => result.error)?.error;
  if (firstError) throw firstError;
}

export async function uploadAndExtract(
  projectId: string,
  file: File,
  documentType: 'electricity_bill' | 'technical_file',
): Promise<{ documentId: string; fields: ExtractedField[] }> {
  const db = requireSupabase();
  const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
  const storagePath = `${projectId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await db.storage.from('solar-documents').upload(storagePath, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
  });
  if (uploadError) throw uploadError;

  const { data: document, error: documentError } = await db.from('uploaded_documents').insert({
    project_id: projectId,
    document_type: documentType,
    storage_path: storagePath,
    original_filename: file.name,
    mime_type: file.type,
    size_bytes: file.size,
    status: 'uploaded',
  }).select('id').single();
  if (documentError) throw documentError;

  const { data, error } = await db.functions.invoke('extract-document', {
    body: { projectId, documentId: document.id },
  });
  if (error) throw error;
  return { documentId: document.id, fields: (data?.fields ?? []) as ExtractedField[] };
}

export async function confirmExtraction(documentId: string, fields: ExtractedField[]): Promise<void> {
  const db = requireSupabase();
  const results = await Promise.all([
    db.from('document_extractions').update({
      confirmed_data: fields,
      confirmed_at: new Date().toISOString(),
    }).eq('document_id', documentId),
    db.from('uploaded_documents').update({ status: 'confirmed' }).eq('id', documentId),
  ]);
  const error = results.find((result) => result.error)?.error;
  if (error) throw error;
}

export async function saveCalculation(projectId: string, result: unknown): Promise<void> {
  if (!isSupabaseConfigured) return;
  const db = requireSupabase();
  const { data: calculation, error } = await db.from('calculation_results').upsert({
    project_id: projectId,
    result,
    formula_version_key: (result as { formulaVersion?: string }).formulaVersion,
    pricing_version_key: (result as { pricingVersion?: string }).pricingVersion,
    calculated_at: new Date().toISOString(),
  }, { onConflict: 'project_id' }).select('id').single();
  if (error) throw error;
  const recommendedSystemKw = (result as { recommendedSystemKw?: number | null }).recommendedSystemKw;
  if (calculation && recommendedSystemKw) {
    const { error: recommendationError } = await db.from('system_recommendations').upsert({
      project_id: projectId,
      calculation_result_id: calculation.id,
      recommended_system_kw: recommendedSystemKw,
      recommendation: result,
    }, { onConflict: 'project_id' });
    if (recommendationError) throw recommendationError;
  }
}

export async function freezeProposal(snapshot: unknown): Promise<string> {
  const projectId = (snapshot as { projectId: string }).projectId;
  if (!isSupabaseConfigured) return crypto.randomUUID();
  const db = requireSupabase();
  const { data, error } = await db.from('proposals').insert({ project_id: projectId, snapshot }).select('id').single();
  if (error) throw error;
  return data.id;
}
