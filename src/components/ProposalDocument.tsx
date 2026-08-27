import { ArrowUpRight, Download, FileText, Printer, Rows3 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ProposalSnapshot } from '../types';
import { buildDynamicDisclaimer } from '../lib/calculationEngine';

const peso = (value: number | null) => value === null ? 'Engineer review' : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(value);

export function ProposalDocument({ snapshot }: { snapshot: ProposalSnapshot }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const { client, calculation, configuration, energy, technical } = snapshot;

  const downloadPdf = async () => {
    if (!ref.current) return;
    setBusy(true);
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
      const canvas = await html2canvas(ref.current, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const width = pdf.internal.pageSize.getWidth();
      const height = canvas.height * width / canvas.width;
      const pageHeight = pdf.internal.pageSize.getHeight();
      let y = 0;
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, y, width, height);
      while (height + y > pageHeight) { y -= pageHeight; pdf.addPage(); pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, y, width, height); }
      pdf.save(`Solar-Solutions-${client.name || 'Solar'}-${calculation.recommendedSystemKw ?? 'Review'}kW.pdf`);
    } finally { setBusy(false); }
  };

  return (
    <section className="proposal-wrap">
      <div className="proposal-format-picker" aria-label="Proposal formats">
        <div className="proposal-format active">
          <FileText size={20} />
          <span><strong>Snapshot Proposal</strong><small>Current approved recommendation and frozen pricing</small></span>
          <span className="format-status">OPEN</span>
        </div>
        <a className="proposal-format" href="./legacy-proposal.html">
          <Rows3 size={20} />
          <span><strong>Two-Option Proposal</strong><small>Compare the verified package options side by side</small></span>
          <ArrowUpRight size={18} />
        </a>
      </div>
      <div className="proposal-actions"><button className="secondary-button" onClick={() => window.print()}><Printer size={17} />Print</button><button className="primary-button" disabled={busy} onClick={() => void downloadPdf()}><Download size={17} />{busy ? 'Preparing PDF…' : 'Download PDF'}</button></div>
      <div className="proposal-paper" ref={ref}>
        <header className="proposal-header"><div className="brand-mark">S</div><div><strong>SOLAR SOLUTIONS</strong><small>Solar PV Project Proposal</small></div><span>{new Date(snapshot.generatedAt).toLocaleDateString('en-PH', { dateStyle: 'long' })}</span></header>
        <section className="proposal-hero"><div><p>RECOMMENDED SOLAR SYSTEM</p><h1>{calculation.recommendedSystemKw ?? 'Review'} <small>kW</small></h1><p>{configuration.systemType === 'hybrid' ? 'Hybrid with backup capability' : 'Grid-tied solar system'}</p></div><div><p>ESTIMATED INVESTMENT</p><h2>{peso(calculation.systemPrice)}</h2><small>Subject to final site validation</small></div></section>
        <section className="proposal-client"><div><span>Prepared for</span><strong>{client.name || 'Client name'}</strong><small>{client.projectName || 'Solar project'} · {client.location || 'Project location'}</small></div><div><span>Current monthly bill</span><strong>{peso(calculation.averageMonthlyBill)}</strong><small>{calculation.monthlyConsumptionKwh.toLocaleString()} kWh estimated consumption</small></div></section>
        <section><h3>System summary</h3><div className="proposal-grid">
          <div><span>Panel array</span><strong>{calculation.panelCount ?? 'TBD'} × {calculation.panelWattage}W</strong></div>
          <div><span>Design capacity</span><strong>{calculation.designCapacityKwp ?? 'TBD'} kWp</strong></div>
          <div><span>Inverter</span><strong>{calculation.inverterModel ?? 'Engineer selection'}</strong></div>
          <div><span>Battery</span><strong>{calculation.batteryModel ?? 'Not included / TBD'}</strong></div>
        </div></section>
        <section><h3>Before and after</h3><div className="bill-comparison proposal-version"><div><span>Before solar</span><strong>{peso(calculation.averageMonthlyBill)}</strong><small>Current monthly bill</small></div><b>→</b><div className="after"><span>After solar</span><strong>{peso(calculation.estimatedAfterSolarBill)}</strong><small>Estimated monthly bill</small></div><div className="saving"><span>Estimated savings</span><strong>{peso(calculation.estimatedMonthlySavings)}/mo</strong><small>{peso(calculation.estimatedAnnualSavings)} annually</small></div></div></section>
        <section><h3>Project notes</h3><p>{technical.status === 'skipped' ? 'Technical Site Information was skipped. A physical site inspection is required before final engineering design.' : 'Technical site information was provided by the client and remains subject to engineer/site verification.'}</p></section>
        <p className="disclaimer">{buildDynamicDisclaimer(energy, calculation)}</p>
        <footer><span>Formula {calculation.formulaVersion}</span><span>Pricing {calculation.pricingVersion}</span><span>Snapshot {snapshot.projectId.slice(0, 8)}</span></footer>
      </div>
    </section>
  );
}
