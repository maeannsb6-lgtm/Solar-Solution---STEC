import { assert } from './assert.ts';

// ---------------------------------------------------------------------------
// "No Sheet writes are performed" — a static guarantee over the actual shipped source, not just
// an assertion about test fixtures. Every Google Sheets API call this Edge Function makes must be
// a spreadsheets.get read; none of Google's write endpoints/parameters may appear anywhere in the
// function's source.
// ---------------------------------------------------------------------------
const FORBIDDEN_GOOGLE_WRITE_TOKENS = [
  'batchUpdate',
  'values.update',
  'valueInputOption',
  ':append',
  'values:append',
  'spreadsheets.batchUpdate',
];

async function readSource(relativePath: string): Promise<string> {
  const url = new URL(relativePath, import.meta.url);
  return await Deno.readTextFile(url);
}

/** Strips `//`-style line comments before scanning for forbidden tokens/imports, so a comment
 *  that documents what the code deliberately does NOT do (e.g. "NEVER calls ... batchUpdate")
 *  can say so without tripping a guard meant to catch actual code. Good enough for this codebase's
 *  comment style (no code-significant `//` inside string literals in these files). */
function stripLineComments(src: string): string {
  const withoutBlockComments = src.replace(/\/\*[\s\S]*?\*\//g, '');
  return withoutBlockComments
    .split('\n')
    .map((line) => {
      const idx = line.indexOf('//');
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join('\n');
}

Deno.test('boq-adapter never references a Google Sheets write endpoint or write parameter', async () => {
  const files = ['../index.ts', '../google-read.ts', '../parsers/standard.ts', '../parsers/huawei.ts'];
  for (const f of files) {
    const src = stripLineComments(await readSource(f));
    for (const token of FORBIDDEN_GOOGLE_WRITE_TOKENS) {
      assert(!src.includes(token), `${f} must not reference "${token}" in actual code — this pipeline is read-only against Google Sheets`);
    }
  }
});

Deno.test('boq-adapter requests only the spreadsheets.readonly OAuth scope', async () => {
  const src = await readSource('../google-read.ts');
  assert(src.includes('spreadsheets.readonly'), 'expected the OAuth scope claim to be spreadsheets.readonly');
  assert(!src.includes('auth/spreadsheets"'), 'must not request the read-write "spreadsheets" scope');
});

Deno.test('boq-adapter mode=preview never calls a Supabase write against boq_approved_lines or boq_snapshot_versions', async () => {
  const src = await readSource('../index.ts');
  // Locate the preview branch's body and check it only reads those two tables.
  const previewStart = src.indexOf("if (mode === 'preview')");
  const approveMarkerStart = src.indexOf('---- approve ----');
  assert(previewStart >= 0 && approveMarkerStart > previewStart, 'expected a clearly separated preview branch before the approve branch');
  const previewBody = src.slice(previewStart, approveMarkerStart);
  assert(!previewBody.includes(".from('boq_approved_lines').insert"), 'preview must never insert into boq_approved_lines');
  assert(!previewBody.includes(".from('boq_snapshot_versions').insert"), 'preview must never insert into boq_snapshot_versions');
});

Deno.test('approval carries active scopes into one replacement snapshot version', async () => {
  const src = await readSource('../index.ts');
  assert(src.includes('replacementByKey'), 'approval must assemble a complete replacement snapshot');
  assert(src.includes('for (const row of activeRows || [])'), 'approval must carry active scopes absent from the current sheet scenario');
  assert(src.includes('replacementByKey.set(key, fromActiveRow(row))'), 'carried rows must be re-versioned into the replacement snapshot');
});

// ---------------------------------------------------------------------------
// "Legacy fallback remains unchanged" — Phase 1 explicitly keeps BOQ_EXCEL_SECTIONS, PACKAGES,
// HUAWEI_BOQ_PROFILES, HUAWEI_GRID_TIED_BOQ_PROFILES as fallback-only, untouched by this work.
// ---------------------------------------------------------------------------
Deno.test('legacy proposal-app fallback constants are present and untouched by the BOQ adapter work', async () => {
  // main moved the proposal application from index.html to solar-energy.html when the 3D landing
  // page was introduced. Keep guarding the production proposal file, not the landing shell.
  const src = await readSource('../../../../solar-energy.html');
  assert(src.includes('BOQ_EXCEL_SECTIONS ='), 'BOQ_EXCEL_SECTIONS must still be defined');
  assert(src.includes('HUAWEI_BOQ_PROFILES ='), 'HUAWEI_BOQ_PROFILES must still be defined');
  assert(src.includes('HUAWEI_GRID_TIED_BOQ_PROFILES ='), 'HUAWEI_GRID_TIED_BOQ_PROFILES must still be defined');
  assert(src.includes('PACKAGES = {'), 'PACKAGES must still be defined');
  // Spot-check one known-unchanged figure from each legacy structure so a silent edit to the
  // fallback data (not just deletion of the identifier) also fails this test.
  assert(src.includes('401388.51'), 'HUAWEI_BOQ_PROFILES[3].target must be unchanged (rollback/fallback only)');
  assert(src.includes('BOQ_EXCEL_PROFIT_RATE = 0.35'), 'the confirmed 35% profit rate constant must be unchanged');
});

Deno.test('boq-adapter is a new, separate function — it does not import from or modify sheets-sync/sheets-webhook/sheets-inspect', async () => {
  const files = ['../index.ts', '../google-read.ts', '../validation.ts', '../table-helpers.ts', '../boq-sections.ts', '../parsers/standard.ts', '../parsers/huawei.ts'];
  const importLine = /^\s*import\b.*$/gm;
  for (const f of files) {
    const src = await readSource(f);
    const imports = (src.match(importLine) || []).join('\n');
    assert(!imports.includes('sheets-sync/'), `${f} must not import from sheets-sync`);
    assert(!imports.includes('sheets-webhook/'), `${f} must not import from sheets-webhook`);
    assert(!imports.includes('sheets-inspect/'), `${f} must not import from sheets-inspect`);
  }
});
