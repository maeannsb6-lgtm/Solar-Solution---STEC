import { Bot, Send, X } from 'lucide-react';
import { useState } from 'react';
import type { CalculationResult } from '../types';
import { isSupabaseConfigured, requireSupabase } from '../lib/supabase';

interface Message { role: 'assistant' | 'user'; content: string }

function localAnswer(question: string, result: CalculationResult): string {
  if (!result.recommendedSystemKw) return 'Complete at least three bills and your electricity rate so I can explain a project-specific recommendation.';
  const q = question.toLowerCase();
  if (q.includes('why') || q.includes('bakit')) return `The ${result.recommendedSystemKw} kW recommendation comes from your average monthly bill of ₱${result.averageMonthlyBill.toLocaleString()} and Solar Solutions sizing rule ${result.formulaVersion}. A physical inspection is still required before final engineering approval.`;
  if (q.includes('battery')) return result.batteryModel ? `Your current hybrid configuration includes ${result.batteryModel}. Final backup duration depends on the confirmed critical-load schedule.` : 'Your current configuration does not include a battery. Choose Hybrid if blackout backup is required.';
  if (q.includes('save') || q.includes('bill')) return `The current estimate is ₱${result.estimatedMonthlySavings.toLocaleString()} monthly savings and an after-solar bill of about ₱${result.estimatedAfterSolarBill.toLocaleString()}. These are estimates, not guarantees.`;
  return `For this project, Solar Solutions currently recommends ${result.recommendedSystemKw} kW with ${result.panelCount} panels. Ask me why it was sized this way, about batteries, estimated savings, or the next step.`;
}

export function SolarAssistant({ projectId, result, currentStep }: { projectId: string; result: CalculationResult; currentStep: string }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', content: 'Hi, I’m your Solar Solutions Engineering Assistant. I can explain your project data and help you move through the assessment.' },
  ]);

  const send = async () => {
    const question = input.trim();
    if (!question || busy) return;
    setInput(''); setBusy(true); setMessages((list) => [...list, { role: 'user', content: question }]);
    try {
      let answer: string;
      if (isSupabaseConfigured) {
        const { data, error } = await requireSupabase().functions.invoke('solar-assistant', { body: { projectId, question, currentStep } });
        if (error) throw error;
        answer = data?.answer ?? 'I could not prepare an answer from the approved project data.';
      } else answer = localAnswer(question, result);
      setMessages((list) => [...list, { role: 'assistant', content: answer }]);
    } catch {
      setMessages((list) => [...list, { role: 'assistant', content: 'The assistant is temporarily unavailable. Your project calculations are still safe and unchanged.' }]);
    } finally { setBusy(false); }
  };

  return (
    <>
      <button className="assistant-fab" onClick={() => setOpen(true)} aria-label="Open Solar Solutions Assistant"><Bot size={23} /></button>
      {open && <aside className="assistant-panel" aria-label="Solar Solutions Engineering Assistant">
        <header><div><Bot size={20} /><span><strong>Solar Engineer</strong><small>Project-aware guidance</small></span></div><button onClick={() => setOpen(false)} aria-label="Close assistant"><X size={20} /></button></header>
        <div className="messages">{messages.map((message, index) => <div key={index} className={`message ${message.role}`}>{message.content}</div>)}{busy && <div className="message assistant typing">Reviewing approved project data…</div>}</div>
        <div className="assistant-input"><input value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void send(); }} placeholder="Ask about your solar project…" /><button onClick={() => void send()}><Send size={18} /></button></div>
      </aside>}
    </>
  );
}
