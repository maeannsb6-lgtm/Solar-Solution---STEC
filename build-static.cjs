'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Explicit deployment boundary: do not publish the repository root. Add new browser
// assets here only after checking their callers. Legacy exports remain in Git.
const PUBLIC_FILES = [
  'index.html', 'app.html', 'support.js', 'runtime-config.js',
  'solar-package-preview.css', 'solar-package-preview.js', 'walkthrough-engine.js',
  'client-monitoring-ui.js', 'client-monitoring.css',
  'privacy.html', 'terms.html', 'legal.css',
  'google1ca39b011efb4d9d.html',
  'supabase-client.js', 'approved-boq-runtime.js', 'data-service.js',
  'google-maps-loader.js', 'navigation-standard.js', 'roof-age-advisory.js',
  'recommendation-visual-cleanup.js', 'sidebar-proposal-review-cleanup.js',
  'assets/sol-engineer-halfbody.png',
];
function build(root = __dirname) {
  execFileSync(process.execPath, [path.join(root, 'generate-runtime-config.cjs')], { stdio: 'inherit' });
  for (const file of PUBLIC_FILES) {
    const asset = fs.statSync(path.join(root, file));
    if (!asset.isFile() || asset.size === 0) throw new Error('Missing or empty public asset: ' + file);
  }
  const output = path.join(root, 'dist');
  // Only this fixed, generated directory is replaced; never a caller-provided output path.
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  for (const file of PUBLIC_FILES) {
    const target = path.join(output, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  return output;
}
if (require.main === module) {
  build();
  console.log('[build-static] Published ' + PUBLIC_FILES.length + ' browser assets to dist.');
}
module.exports = { build, PUBLIC_FILES };
