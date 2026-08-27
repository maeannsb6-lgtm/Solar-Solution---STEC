import { History, LockKeyhole, Plus, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SizingRule } from '../types';
import { DEFAULT_SIZING_RULES } from '../data/defaultRules';
import { isSupabaseConfigured, requireSupabase } from '../lib/supabase';

export function AdminFormulaManagement({ role }: { role: 'client' | 'engineer' | 'admin' }) {
  const [rules, setRules] = useState<SizingRule[]>(DEFAULT_SIZING_RULES);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [history, setHistory] = useState<Array<{ id: string; version_key: string; change_reason: string; created_at: string }>>([]);

  useEffect(() => {
    if (!isSupabaseConfigured || role !== 'admin') return;
    const db = requireSupabase();
    void Promise.all([
      db.from('formula_rules').select('id,max_monthly_bill_exclusive,recommended_kw,source').eq('active', true).order('max_monthly_bill_exclusive'),
      db.from('formula_versions').select('id,version_key,change_reason,created_at').order('created_at', { ascending: false }).limit(8),
    ]).then(([rulesResult, historyResult]) => {
      if (rulesResult.data?.length) setRules(rulesResult.data.map((row) => ({ id: row.id, maxMonthlyBillExclusive: row.max_monthly_bill_exclusive, recommendedKw: row.recommended_kw, source: row.source })));
      if (historyResult.data) setHistory(historyResult.data);
    });
  }, [role]);

  if (role !== 'admin') return <section className="locked-panel"><LockKeyhole size={30} /><h2>Admin authorization required</h2><p>Formula, pricing, equipment, and publishing controls are protected by server-side role checks and RLS.</p></section>;

  const update = (index: number, key: 'maxMonthlyBillExclusive' | 'recommendedKw', value: number) => setRules((current) => current.map((rule, i) => i === index ? { ...rule, [key]: value } : rule));
  const publish = async () => {
    if (!reason.trim()) { setStatus('Add a reason before publishing.'); return; }
    if (!isSupabaseConfigured) { setStatus('Preview saved in demo mode. Connect Supabase to publish a version.'); return; }
    setStatus('Publishing version…');
    const { error } = await requireSupabase().rpc('publish_formula_version', { p_rules: rules, p_reason: reason.trim() });
    setStatus(error ? error.message : 'New formula version published. Future calculations will use it.');
    if (!error) setReason('');
  };

  return (
    <section className="admin-page">
      <div className="section-heading"><div><p className="eyebrow">ADMIN ONLY</p><h1>Formula & Calculation Management</h1><p>Structured rules replace raw executable formulas. Publishing creates an immutable version and audit entry.</p></div><LockKeyhole size={30} /></div>
      <div className="admin-layout">
        <div className="card">
          <div className="card-title"><h2>System sizing thresholds</h2><span>{rules.length} rules</span></div>
          <div className="rule-table"><div className="rule-head"><span>Monthly bill below</span><span>Recommended system</span><span>Source</span></div>
          {rules.map((rule, index) => <div className="rule-row" key={rule.id}>
            <label>₱<input type="number" min="0" value={rule.maxMonthlyBillExclusive} onChange={(event) => update(index, 'maxMonthlyBillExclusive', Number(event.target.value))} /></label>
            <label><input type="number" min="0" step="0.5" value={rule.recommendedKw} onChange={(event) => update(index, 'recommendedKw', Number(event.target.value))} /> kW</label>
            <small>{rule.source}</small>
          </div>)}</div>
          <button className="ghost-button" onClick={() => setRules((current) => [...current, { id: crypto.randomUUID(), maxMonthlyBillExclusive: (current.at(-1)?.maxMonthlyBillExclusive ?? 0) + 5000, recommendedKw: (current.at(-1)?.recommendedKw ?? 0) + 5, source: 'Admin rule' }])}><Plus size={16} />Add threshold</button>
          <label className="publish-reason">Reason for change<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Example: Updated Solar Solutions engineering sizing policy effective September 2026" /></label>
          <div className="button-row"><button className="secondary-button" onClick={() => setRules(DEFAULT_SIZING_RULES)}>Reset preview</button><button className="primary-button" onClick={() => void publish()}><Save size={17} />Preview & publish</button></div>
          {status && <p className="form-message">{status}</p>}
        </div>
        <aside className="card history-card"><div className="card-title"><h2><History size={18} />Version history</h2></div>{history.length ? history.map((entry) => <div className="history-item" key={entry.id}><strong>{entry.version_key}</strong><span>{entry.change_reason}</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>) : <p>No deployed history is available in demo mode.</p>}</aside>
      </div>
    </section>
  );
}
