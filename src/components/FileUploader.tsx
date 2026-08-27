import { Check, FileSearch, UploadCloud, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ExtractedField } from '../types';
import { isSupabaseConfigured } from '../lib/supabase';
import { confirmExtraction, uploadAndExtract } from '../lib/projectRepository';

const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'text/plain'];
const MAX_BYTES = 10 * 1024 * 1024;

function localTextExtraction(text: string): ExtractedField[] {
  const patterns: Array<[string, string, RegExp]> = [
    ['monthlyBill', 'Monthly bill', /(?:amount due|monthly bill|total)[^\d]{0,20}(\d[\d,.]*)/i],
    ['monthlyConsumptionKwh', 'Monthly consumption', /(?:consumption|usage)[^\d]{0,20}(\d[\d,.]*)\s*kwh/i],
    ['electricityRate', 'Electricity rate', /(?:rate)[^\d]{0,20}(\d[\d,.]*)\s*(?:\/\s*kwh|per kwh)/i],
    ['roofType', 'Roof type', /roof\s*type\s*[:,-]\s*([^\r\n,]+)/i],
    ['voltage', 'Voltage', /voltage\s*[:,-]\s*([^\r\n,]+)/i],
    ['phase', 'Phase', /phase\s*[:,-]\s*([^\r\n,]+)/i],
  ];
  return patterns.flatMap(([key, label, pattern]) => {
    const match = text.match(pattern);
    return match ? [{ key, label, value: match[1].trim(), confidence: 0.72, confirmed: false }] : [];
  });
}

export function FileUploader({
  projectId,
  documentType,
  onConfirm,
}: {
  projectId: string;
  documentType: 'electricity_bill' | 'technical_file';
  onConfirm: (fields: ExtractedField[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'reading' | 'review' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState<ExtractedField[]>([]);
  const [documentId, setDocumentId] = useState<string | null>(null);

  const processFile = async (file: File) => {
    if (!ALLOWED.includes(file.type) && !/\.(pdf|jpe?g|png|xlsx|csv|txt)$/i.test(file.name)) {
      setStatus('error'); setMessage('Use PDF, JPG, PNG, XLSX, CSV, or TXT.'); return;
    }
    if (file.size > MAX_BYTES) { setStatus('error'); setMessage('Maximum file size is 10 MB.'); return; }
    try {
      setStatus('uploading'); setMessage(file.name);
      let extracted: ExtractedField[];
      if (isSupabaseConfigured) {
        setStatus('reading');
        const result = await uploadAndExtract(projectId, file, documentType);
        setDocumentId(result.documentId);
        extracted = result.fields;
      } else if (/\.(csv|txt)$/i.test(file.name) || file.type.startsWith('text/')) {
        setStatus('reading');
        extracted = localTextExtraction(await file.text());
      } else {
        throw new Error('Connect Supabase to securely process PDF, image, and Excel documents.');
      }
      if (!extracted.length) throw new Error('No reliable matching fields were found. You can enter the details manually.');
      setFields(extracted); setStatus('review');
    } catch (error) {
      setStatus('error'); setMessage(error instanceof Error ? error.message : 'The document could not be processed.');
    }
  };

  const updateField = (index: number, value: string) => setFields((current) => current.map((field, i) => i === index ? { ...field, value } : field));
  const toggle = (index: number) => setFields((current) => current.map((field, i) => i === index ? { ...field, confirmed: !field.confirmed } : field));

  return (
    <div className="uploader">
      <input ref={inputRef} hidden type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void processFile(file);
        event.target.value = '';
      }} />
      {status !== 'review' && (
        <button className="upload-button" onClick={() => inputRef.current?.click()}>
          <UploadCloud size={22} /><span><strong>Upload file to auto-fill</strong><small>PDF, image, Excel, or text · up to 10 MB</small></span>
        </button>
      )}
      {(status === 'uploading' || status === 'reading') && <div className="upload-status"><div className="loader small" /><span>{status === 'uploading' ? 'Uploading securely…' : 'Reading the file and matching fields…'}</span></div>}
      {status === 'error' && <div className="error-banner"><X size={18} /><span>{message}</span></div>}
      {status === 'review' && (
        <div className="extraction-review">
          <div className="review-title"><FileSearch size={20} /><div><strong>Information detected</strong><small>Review and confirm each value before it affects calculations.</small></div></div>
          {fields.map((field, index) => (
            <label className="extracted-row" key={field.key}>
              <input type="checkbox" checked={field.confirmed} onChange={() => toggle(index)} />
              <span>{field.label}<small>{Math.round(field.confidence * 100)}% confidence</small></span>
              <input value={String(field.value)} onChange={(event) => updateField(index, event.target.value)} />
            </label>
          ))}
          <div className="button-row">
            <button className="secondary-button" onClick={() => { setStatus('idle'); setFields([]); }}>Cancel</button>
            <button className="primary-button" disabled={!fields.some((field) => field.confirmed)} onClick={() => {
              const confirmed = fields.filter((field) => field.confirmed);
              onConfirm(confirmed);
              if (documentId) void confirmExtraction(documentId, confirmed);
              setStatus('idle'); setFields([]); setDocumentId(null);
            }}><Check size={17} />Confirm selected</button>
          </div>
        </div>
      )}
    </div>
  );
}
