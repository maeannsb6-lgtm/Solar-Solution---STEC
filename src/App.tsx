import { ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronRight, FileText, LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, Sparkles, Sun, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminFormulaManagement } from './components/AdminFormulaManagement';
import { AuthGate, type AuthContextValue } from './components/AuthGate';
import { FileUploader } from './components/FileUploader';
import { ProposalDocument } from './components/ProposalDocument';
import { SolarAssistant } from './components/SolarAssistant';
import { useAutosave } from './hooks/useAutosave';
import { buildDynamicDisclaimer, calculateSolarProject } from './lib/calculationEngine';
import { freezeProposal, loadProject, loadPublishedRules, saveCalculation, saveProject } from './lib/projectRepository';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { DEFAULT_ASSUMPTIONS, DEFAULT_PACKAGE_RULES, DEFAULT_SIZING_RULES } from './data/defaultRules';
import type { CalculationAssumptions, ClientInformation, EnergyProfile, ExtractedField, PackageRule, ProposalSnapshot, SizingRule, SolarProjectState, SystemConfiguration, TechnicalSiteInformation } from './types';

const STEPS = ['Client Information', 'Energy Profile', 'Technical Site Information', 'System Configuration', 'Before / After Bill', 'System Recommendation', 'Proposal Review', 'Generate Proposal'] as const;
const PROJECT_ID_KEY = 'stec-current-project-id';

const blankClient: ClientInformation = { name: '', email: '', phone: '', projectName: '', propertyType: 'Residential', location: '' };
const blankEnergy: EnergyProfile = { billLabels: ['January', 'February', 'March', 'April', 'May'], monthlyBills: [3500, 2600, 3000, 4500, 5000], electricityRate: 10, monthlyConsumptionKwh: null, loadUsage: 'Mixed / Both' };
const blankTechnical: TechnicalSiteInformation = { status: 'pending', floors: '', roofArea: '', roofType: '', roofAge: '', roofCondition: '', roofOrientation: '', shadingCondition: '', rafterSize: '', rafterSpacing: '', breakerAT: '', voltage: '', phase: '', breakerSpace: '', siteAccess: '', remarks: '' };
const blankConfiguration: SystemConfiguration = { systemType: 'hybrid', batteryRequired: true, backupPriority: 'essential', installationPreference: 'roof' };

function createProject(): SolarProjectState {
  const id = localStorage.getItem(PROJECT_ID_KEY) || crypto.randomUUID();
  localStorage.setItem(PROJECT_ID_KEY, id);
  return { id, status: 'draft', client: blankClient, energy: blankEnergy, technical: blankTechnical, configuration: blankConfiguration, proposalSnapshot: null };
}

const peso = (value: number | null) => value === null ? 'Engineer review' : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(value);

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function StepHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) {
  return <div className="step-heading"><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p>{body}</p></div>;
}

function SolarPlatform({ auth }: { auth: AuthContextValue }) {
  const [project, setProject] = useState<SolarProjectState>(() => createProject());
  const [step, setStep] = useState(0);
  const [screen, setScreen] = useState<'wizard' | 'admin'>('wizard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState('');
  const [sizingRules, setSizingRules] = useState<SizingRule[]>(DEFAULT_SIZING_RULES);
  const [packageRules, setPackageRules] = useState<PackageRule[]>(DEFAULT_PACKAGE_RULES);
  const [assumptions, setAssumptions] = useState<CalculationAssumptions>(DEFAULT_ASSUMPTIONS);
  const calculation = useMemo(() => calculateSolarProject(project.energy, project.configuration, sizingRules, packageRules, assumptions), [project.energy, project.configuration, sizingRules, packageRules, assumptions]);

  useEffect(() => {
    void Promise.all([loadProject(project.id), loadPublishedRules()]).then(([stored, rules]) => {
      if (stored) setProject(stored);
      setSizingRules(rules.sizing); setPackageRules(rules.packages); setAssumptions(rules.assumptions);
    }).catch(() => setNotice('Saved project or published rules could not be loaded. Verified local rules are active.')).finally(() => setLoaded(true));
  }, [project.id]);

  const persist = useCallback(async (value: SolarProjectState) => { await saveProject(value); await saveCalculation(value.id, calculateSolarProject(value.energy, value.configuration, sizingRules, packageRules, assumptions)); }, [assumptions, packageRules, sizingRules]);
  const saveStatus = useAutosave(project, persist);

  const updateClient = (key: keyof ClientInformation, value: string) => setProject((current) => ({ ...current, client: { ...current.client, [key]: value } }));
  const updateEnergy = <K extends keyof EnergyProfile>(key: K, value: EnergyProfile[K]) => setProject((current) => ({ ...current, energy: { ...current.energy, [key]: value } }));
  const updateTechnical = (key: keyof TechnicalSiteInformation, value: string) => setProject((current) => ({ ...current, technical: { ...current.technical, [key]: value, status: 'pending' } }));
  const updateConfiguration = <K extends keyof SystemConfiguration>(key: K, value: SystemConfiguration[K]) => setProject((current) => ({ ...current, configuration: { ...current.configuration, [key]: value } }));

  const applyEnergyExtraction = (fields: ExtractedField[]) => {
    const next = { ...project.energy };
    for (const field of fields) {
      const value = Number(String(field.value).replace(/[^\d.]/g, ''));
      if (field.key === 'monthlyBill' && value > 0) next.monthlyBills = [value, ...next.monthlyBills.slice(1)];
      if (field.key === 'monthlyConsumptionKwh' && value > 0) next.monthlyConsumptionKwh = value;
      if (field.key === 'electricityRate' && value > 0) next.electricityRate = value;
    }
    updateEnergy('monthlyBills', next.monthlyBills); updateEnergy('monthlyConsumptionKwh', next.monthlyConsumptionKwh); updateEnergy('electricityRate', next.electricityRate);
  };
  const applyTechnicalExtraction = (fields: ExtractedField[]) => fields.forEach((field) => { if (field.key in project.technical) updateTechnical(field.key as keyof TechnicalSiteInformation, String(field.value)); });

  const generateProposal = async () => {
    if (!calculation.recommendedSystemKw) { setNotice('Complete valid energy information before generating a proposal.'); setStep(1); return; }
    const snapshot: ProposalSnapshot = { projectId: project.id, client: structuredClone(project.client), energy: structuredClone(project.energy), technical: structuredClone(project.technical), configuration: structuredClone(project.configuration), calculation: structuredClone(calculation), generatedAt: new Date().toISOString() };
    setNotice('Freezing the approved calculation and pricing snapshot…');
    try {
      await freezeProposal(snapshot);
      setProject((current) => ({ ...current, status: 'proposal_generated', proposalSnapshot: snapshot }));
      setStep(7); setNotice('Proposal snapshot created. Later formula changes will not alter it.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Proposal generation failed.'); }
  };

  const validBills = project.energy.monthlyBills.filter((bill) => bill > 0).length;
  const canContinue = step !== 1 || (validBills >= 3 && project.energy.electricityRate > 0);
  const next = () => { if (step === 6) void generateProposal(); else setStep((value) => Math.min(7, value + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  if (!loaded) return <main className="center-screen"><div className="loader" /><p>Restoring your project…</p></main>;

  const renderStep = () => {
    if (step === 0) return <section className="step-card"><StepHeading eyebrow="STEP 1 OF 8" title="Tell us about your project" body="We’ll use these details throughout the engineering assessment and final proposal." /><div className="form-grid">
      <Field label="Client / company name"><input value={project.client.name} onChange={(e) => updateClient('name', e.target.value)} placeholder="Juan Dela Cruz" /></Field>
      <Field label="Project name"><input value={project.client.projectName} onChange={(e) => updateClient('projectName', e.target.value)} placeholder="Residence Solar Upgrade" /></Field>
      <Field label="Email"><input type="email" value={project.client.email} onChange={(e) => updateClient('email', e.target.value)} placeholder="client@example.com" /></Field>
      <Field label="Phone"><input value={project.client.phone} onChange={(e) => updateClient('phone', e.target.value)} placeholder="+63 9xx xxx xxxx" /></Field>
      <Field label="Property type"><select value={project.client.propertyType} onChange={(e) => updateClient('propertyType', e.target.value)}><option>Residential</option><option>Commercial</option><option>Industrial</option></select></Field>
      <Field label="Project location"><input value={project.client.location} onChange={(e) => updateClient('location', e.target.value)} placeholder="City, Province" /></Field>
    </div></section>;

    if (step === 1) return <section className="step-card"><StepHeading eyebrow="STEP 2 OF 8" title="Build your Energy Profile" body="Add at least three recent bills or upload a statement so we can calculate one consistent recommendation." /><FileUploader projectId={project.id} documentType="electricity_bill" onConfirm={applyEnergyExtraction} /><div className="bill-grid">{project.energy.monthlyBills.map((bill, index) => <Field key={index} label={project.energy.billLabels[index]}><div className="money-input"><span>₱</span><input type="number" min="0" value={bill || ''} onChange={(e) => updateEnergy('monthlyBills', project.energy.monthlyBills.map((item, i) => i === index ? Number(e.target.value) : item))} /></div></Field>)}</div><div className="form-grid compact"><Field label="Electricity rate" hint="Current peso per kWh from the bill"><div className="unit-input"><input type="number" min="0" step="0.01" value={project.energy.electricityRate} onChange={(e) => updateEnergy('electricityRate', Number(e.target.value))} /><span>₱/kWh</span></div></Field><Field label="Monthly consumption (optional)" hint="Leave blank to derive it from bill ÷ rate"><div className="unit-input"><input type="number" min="0" value={project.energy.monthlyConsumptionKwh ?? ''} onChange={(e) => updateEnergy('monthlyConsumptionKwh', e.target.value ? Number(e.target.value) : null)} /><span>kWh</span></div></Field><Field label="When do you use most power?"><select value={project.energy.loadUsage} onChange={(e) => updateEnergy('loadUsage', e.target.value as EnergyProfile['loadUsage'])}><option>Daytime</option><option>Nighttime</option><option>Mixed / Both</option></select></Field></div>{!canContinue && <div className="error-banner">Enter at least three bills and a valid electricity rate.</div>}</section>;

    if (step === 2) return <section className="step-card"><div className="optional-badge">OPTIONAL · YOU CAN SKIP THIS STEP</div><StepHeading eyebrow="STEP 3 OF 8" title="Technical Site Information" body="These fields follow the technical inputs in the Solar Solutions reference workbooks. An engineer will verify them during site inspection." /><FileUploader projectId={project.id} documentType="technical_file" onConfirm={applyTechnicalExtraction} /><div className="form-grid technical-grid">{([
      ['floors','Number of floors'],['roofArea','Usable roof area (m²)'],['roofType','Roof type / material'],['roofAge','Roof age'],['roofCondition','Roof condition'],['roofOrientation','Roof orientation'],['shadingCondition','Shading condition'],['rafterSize','Rafter size'],['rafterSpacing','Rafter spacing'],['breakerAT','Main breaker rating (AT)'],['voltage','Service voltage'],['phase','Electrical phase'],['breakerSpace','Available breaker space'],['siteAccess','Site access notes'],['remarks','Engineer notes'],
    ] as Array<[keyof TechnicalSiteInformation,string]>).map(([key, label]) => <Field key={key} label={label}>{key === 'remarks' ? <textarea value={project.technical[key]} onChange={(e) => updateTechnical(key, e.target.value)} /> : <input value={project.technical[key]} onChange={(e) => updateTechnical(key, e.target.value)} />}</Field>)}</div><button className="skip-button" onClick={() => { setProject((current) => ({ ...current, technical: { ...current.technical, status: 'skipped' } })); setStep(3); }}>Skip for now <ArrowRight size={16} /></button></section>;

    if (step === 3) return <section className="step-card"><StepHeading eyebrow="STEP 4 OF 8" title="Choose your system configuration" body="Select your priorities first. Solar Solutions’ calculation engine will then match the configuration to your energy profile." /><div className="option-grid"><button className={`option-card ${project.configuration.systemType === 'hybrid' ? 'selected' : ''}`} onClick={() => { updateConfiguration('systemType','hybrid'); updateConfiguration('batteryRequired',true); }}><span className="option-icon"><Sparkles /></span><strong>Hybrid + battery</strong><p>Solar savings with configurable backup capability during outages.</p>{project.configuration.systemType === 'hybrid' && <CheckCircle2 />}</button><button className={`option-card ${project.configuration.systemType === 'ongrid' ? 'selected' : ''}`} onClick={() => { updateConfiguration('systemType','ongrid'); updateConfiguration('batteryRequired',false); updateConfiguration('backupPriority','none'); }}><span className="option-icon"><Sun /></span><strong>Grid-tied</strong><p>Solar savings while the grid is available; no standard blackout backup.</p>{project.configuration.systemType === 'ongrid' && <CheckCircle2 />}</button></div><div className="form-grid compact"><Field label="Backup priority"><select disabled={project.configuration.systemType === 'ongrid'} value={project.configuration.backupPriority} onChange={(e) => updateConfiguration('backupPriority', e.target.value as SystemConfiguration['backupPriority'])}><option value="essential">Essential loads</option><option value="whole-property">Whole property</option><option value="none">No backup</option></select></Field><Field label="Installation preference"><select value={project.configuration.installationPreference} onChange={(e) => updateConfiguration('installationPreference', e.target.value as SystemConfiguration['installationPreference'])}><option value="roof">Roof-mounted</option><option value="ground">Ground-mounted</option><option value="engineer-review">Let the engineer decide</option></select></Field></div>{calculation.needsEngineeringReview && <div className="warning-banner">This configuration or size is outside the verified 3/6/10 kW package set. Pricing and equipment require engineering approval.</div>}</section>;

    if (step === 4) return <section className="step-card"><StepHeading eyebrow="STEP 5 OF 8" title="Before and after your solar system" body="A clear comparison using your current rate, consumption, and the same recommended system used everywhere else." /><div className="bill-comparison"><div><span>Before solar</span><strong>{peso(calculation.averageMonthlyBill)}</strong><small>{calculation.monthlyConsumptionKwh.toLocaleString()} kWh / month</small></div><b>→</b><div className="after"><span>After solar</span><strong>{peso(calculation.estimatedAfterSolarBill)}</strong><small>Estimated monthly bill</small></div><div className="saving"><span>Estimated savings</span><strong>{peso(calculation.estimatedMonthlySavings)}/mo</strong><small>{peso(calculation.estimatedAnnualSavings)} annually</small></div></div><div className="assumption-strip"><ShieldCheck /><p>{buildDynamicDisclaimer(project.energy, calculation)}</p></div></section>;

    if (step === 5) return <section className="step-card recommendation-step"><StepHeading eyebrow="STEP 6 OF 8" title="Your Solar Solutions system recommendation" body="One recommendation, calculated from the approved sizing rules and reused by bill analysis, AI context, BOQ, and proposal." /><div className="recommendation-hero"><div><p>RECOMMENDED SOLAR SYSTEM</p><h2>{calculation.recommendedSystemKw ?? '—'} <small>kW</small></h2><span>Best match for your current monthly electricity profile</span></div><div className="recommendation-metrics"><div><span>Panel array</span><strong>{calculation.panelCount ?? 'TBD'} × {calculation.panelWattage}W</strong></div><div><span>Generation</span><strong>{calculation.estimatedMonthlyGenerationKwh.toLocaleString()} kWh/mo</strong></div><div><span>Grid offset</span><strong>{calculation.offsetPercent}%</strong></div><div><span>Investment</span><strong>{peso(calculation.systemPrice)}</strong></div></div></div><div className="why-card"><h3>Why this system?</h3><p>Your average monthly bill of {peso(calculation.averageMonthlyBill)} maps to {calculation.recommendedSystemKw ?? 'an engineer-reviewed'} kW under formula version <strong>{calculation.formulaVersion}</strong>. The proposed array uses {calculation.panelCount ?? 'a to-be-confirmed number of'} panels and is estimated to produce {calculation.estimatedMonthlyGenerationKwh.toLocaleString()} kWh each month. Final design remains subject to site inspection.</p></div></section>;

    if (step === 6) return <section className="step-card"><StepHeading eyebrow="STEP 7 OF 8" title="Review before generating" body="Confirm the exact data that will be frozen into the proposal snapshot." /><div className="review-sections"><ReviewRow title="Client" value={`${project.client.name || 'Not provided'} · ${project.client.location || 'Location not provided'}`} onEdit={() => setStep(0)} /><ReviewRow title="Energy profile" value={`${peso(calculation.averageMonthlyBill)} average · ${calculation.monthlyConsumptionKwh.toLocaleString()} kWh · ₱${project.energy.electricityRate}/kWh`} onEdit={() => setStep(1)} /><ReviewRow title="Technical site" value={project.technical.status === 'skipped' ? 'Skipped — site inspection required' : 'Information provided — pending engineer verification'} onEdit={() => setStep(2)} /><ReviewRow title="Configuration" value={`${project.configuration.systemType === 'hybrid' ? 'Hybrid' : 'Grid-tied'} · ${project.configuration.backupPriority} backup`} onEdit={() => setStep(3)} /><ReviewRow title="Recommendation" value={`${calculation.recommendedSystemKw ?? 'Review'} kW · ${calculation.panelCount ?? 'TBD'} panels · ${peso(calculation.systemPrice)}`} onEdit={() => setStep(5)} /></div><div className="assumption-strip"><ShieldCheck /><p>{buildDynamicDisclaimer(project.energy, calculation)}</p></div></section>;

    return project.proposalSnapshot ? <ProposalDocument snapshot={project.proposalSnapshot} /> : <section className="step-card"><StepHeading eyebrow="STEP 8 OF 8" title="Generate Proposal" body="Return to review and generate a frozen proposal snapshot." /></section>;
  };

  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}><div className="sidebar-brand"><div className="brand-mark">S</div><span><strong>Solar Solutions</strong><small>Proposal Platform</small></span><button className="mobile-close" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X /></button></div><nav><button className={screen === 'wizard' ? 'active' : ''} onClick={() => { setScreen('wizard'); setMenuOpen(false); }}><LayoutDashboard />Client project</button>{auth.role === 'admin' && <button className={screen === 'admin' ? 'active' : ''} onClick={() => { setScreen('admin'); setMenuOpen(false); }}><Settings />Formula management</button>}<a href="/legacy-proposal.html"><FileText />Legacy proposal</a></nav><div className="sidebar-footer"><div><span className="avatar">{(auth.user?.email || 'D').slice(0,1).toUpperCase()}</span><span><strong>{auth.isDemo ? 'Demo workspace' : auth.user?.email}</strong><small>{auth.role}</small></span></div>{supabase && <button aria-label="Sign out" onClick={() => { if (supabase) void supabase.auth.signOut(); }}><LogOut /></button>}</div></aside>
    {menuOpen && <button className="backdrop" onClick={() => setMenuOpen(false)} />}
    <main className="main-content"><header className="topbar"><button className="menu-button" aria-label="Open navigation" onClick={() => setMenuOpen(true)}><Menu /></button><div><span className="topbar-title">{screen === 'admin' ? 'Solar administration' : STEPS[step]}</span><small>Project {project.id.slice(0,8).toUpperCase()}</small></div><div className={`save-state ${saveStatus}`}><span />{saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save failed' : 'Saved'}</div></header>
      {auth.isDemo && <div className="demo-banner"><ShieldCheck />Demo mode stores data only in this browser. Connect Supabase for authentication, private storage, extraction, RLS, and admin publishing.</div>}
      {notice && <button className="notice" onClick={() => setNotice('')}>{notice}<X size={16} /></button>}
      {screen === 'admin' ? <AdminFormulaManagement role={auth.role} /> : <><div className="progress-shell"><div className="progress-track"><span style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div><div className="progress-steps">{STEPS.map((label, index) => <button key={label} className={`${index === step ? 'active' : ''} ${index < step ? 'done' : ''}`} onClick={() => setStep(index)}><span>{index < step ? <Check size={13} /> : index + 1}</span><small>{label}</small></button>)}</div></div><div className="workspace">{renderStep()}{step < 7 && <div className="wizard-nav"><button className="secondary-button" disabled={step === 0} onClick={() => setStep((value) => Math.max(0, value - 1))}><ArrowLeft />Previous</button><button className="primary-button" disabled={!canContinue} onClick={next}>{step === 6 ? 'Generate proposal' : 'Continue'}<ArrowRight /></button></div>}</div><SolarAssistant projectId={project.id} result={calculation} currentStep={STEPS[step]} /></>}
    </main>
  </div>;
}

function ReviewRow({ title, value, onEdit }: { title: string; value: string; onEdit: () => void }) { return <div className="review-row"><span><strong>{title}</strong><small>{value}</small></span><button onClick={onEdit}>Edit <ChevronRight size={15} /></button></div>; }

export default function App() { return <AuthGate>{(auth) => <SolarPlatform auth={auth} />}</AuthGate>; }
