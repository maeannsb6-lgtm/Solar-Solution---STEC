#!/usr/bin/env node
// Build-time Graphify-style knowledge export for the Solar Engineer Assistant.
//
// WHAT THIS IS: a small, dependency-free Node script that reads the curated, approved-only
// source tree in assistant-knowledge/**/*.md and compiles it into
// supabase/functions/assistant-chat/graphify-knowledge.json — a sanitized, structured artifact
// of NODES (products, engineering concepts, compatibility rules, system sizes, technical
// conditions, FAQ, etc.) and RELATIONSHIPS between them (e.g. product --compatible_with-->
// inverter, system size --recommended_component--> product, technical condition --requires-->
// engineering rule).
//
// WHAT THIS IS NOT: it does not read, touch, or derive anything from graphify-out/graph.json
// (the repository-development knowledge graph — internal code structure, screenshots, dev
// artifacts). That file must never be exposed to the browser or sent to Gemini; this script has
// no dependency on it and no path even references it. It also does not require the `graphify`
// CLI to be installed — assistant-knowledge/ is plain Markdown+frontmatter, this script is the
// entire "indexing" step, and the output is a plain JSON artifact assistant-chat/index.ts loads
// at cold start. If a real `graphify` CLI/pipeline becomes available for this content later, it
// can replace this script's internals without changing anything downstream (same output shape).
//
// USAGE:
//   node scripts/build-assistant-knowledge.cjs
// Run this whenever assistant-knowledge/ content changes, then redeploy the Edge Function
// (`supabase functions deploy assistant-chat`) so the new graphify-knowledge.json ships with it
// — Edge Function deploys bundle whatever files sit in the function's directory at deploy time;
// editing assistant-knowledge/ alone does not update what's already deployed.
//
// SOURCE FILE FORMAT (assistant-knowledge/<category>/*.md):
//   ---
//   id: some-unique-id
//   type: product | engineering_concept | compatibility_rule | system_size | technical_condition
//         | engineering_rule | proposal_concept | faq
//   category: panel | inverter | battery              (optional, products only)
//   tags: comma, separated, lowercase, keywords
//   title: Human-readable title
//   relationships:
//     - predicate -> target-node-id
//     - predicate -> target-node-id : optional short note about the relationship
//   ---
//   Body markdown becomes this node's `content`.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'assistant-knowledge');
const OUT_FILE = path.join(ROOT, 'supabase', 'functions', 'assistant-chat', 'graphify-knowledge.json');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// Minimal frontmatter parser — intentionally not a general YAML parser (no external deps, no
// package.json in this repo by design). Supports exactly the shapes this content actually uses:
// `key: value` scalars, `tags: a, b, c` comma lists, and one nested list key (`relationships:`
// followed by `  - ...` lines). Good enough for a small, hand-authored, reviewed source tree;
// not intended as a general-purpose Markdown/YAML toolchain.
function parseFrontmatter(raw, filePath) {
  const lines = raw.split(/\r?\n/);
  if (lines[0].trim() !== '---') {
    throw new Error(filePath + ': must start with a "---" frontmatter block');
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') { closeIdx = i; break; }
  }
  if (closeIdx === -1) throw new Error(filePath + ': frontmatter block is never closed with "---"');

  const fm = {};
  let currentListKey = null;
  for (let i = 1; i < closeIdx; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const listItemMatch = line.match(/^\s{2,}-\s+(.*)$/);
    if (listItemMatch && currentListKey) {
      fm[currentListKey] = fm[currentListKey] || [];
      fm[currentListKey].push(listItemMatch[1].trim());
      continue;
    }
    const kvMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (!kvMatch) throw new Error(filePath + ': unrecognized frontmatter line: ' + JSON.stringify(line));
    const [, key, value] = kvMatch;
    if (value.trim() === '') {
      currentListKey = key; // e.g. "relationships:" followed by indented "- ..." lines
      fm[key] = fm[key] || [];
    } else {
      currentListKey = null;
      fm[key] = value.trim();
    }
  }

  const body = lines.slice(closeIdx + 1).join('\n').trim();
  return { fm, body };
}

function parseRelationship(line, filePath) {
  const m = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*->\s*([^:]+?)\s*(?::\s*(.*))?$/);
  if (!m) throw new Error(filePath + ': relationship line does not match "predicate -> target-id[: note]": ' + JSON.stringify(line));
  const [, predicate, object, note] = m;
  return { predicate: predicate.trim(), object: object.trim(), note: note ? note.trim() : undefined };
}

function build() {
  if (!fs.existsSync(SOURCE_DIR)) {
    console.error('[build-assistant-knowledge] assistant-knowledge/ does not exist — nothing to build.');
    process.exit(1);
  }

  const files = walk(SOURCE_DIR).sort();
  const nodes = [];
  const relationships = [];
  const seenIds = new Set();

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const { fm, body } = parseFrontmatter(raw, file);
    if (!fm.id) throw new Error(file + ': missing required "id" field');
    if (!fm.title) throw new Error(file + ': missing required "title" field');
    if (seenIds.has(fm.id)) throw new Error(file + ': duplicate id "' + fm.id + '" — ids must be unique across assistant-knowledge/');
    seenIds.add(fm.id);

    const tags = (fm.tags || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    const relSource = fm.relationships || [];
    const rels = relSource.map((line) => parseRelationship(line, file));

    nodes.push({
      id: fm.id,
      type: fm.type || 'concept',
      category: fm.category || undefined,
      title: fm.title,
      tags,
      content: body,
      sourceFile: path.relative(ROOT, file).replace(/\\/g, '/'),
    });

    for (const rel of rels) {
      relationships.push({ subject: fm.id, predicate: rel.predicate, object: rel.object, note: rel.note });
    }
  }

  // Sanity check (warn only, never fails the build): a relationship pointing at an id that
  // doesn't exist yet is allowed during incremental authoring, but should be visible so it
  // doesn't silently retrieve nothing at runtime.
  const idSet = new Set(nodes.map((n) => n.id));
  for (const rel of relationships) {
    if (!idSet.has(rel.object)) {
      console.warn('[build-assistant-knowledge] warning: relationship ' + rel.subject + ' --' + rel.predicate + '--> ' + rel.object + ' references an unknown node id.');
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    sourceDir: 'assistant-knowledge/',
    nodeCount: nodes.length,
    relationshipCount: relationships.length,
    nodes,
    relationships,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2) + '\n');
  console.log('[build-assistant-knowledge] wrote ' + path.relative(ROOT, OUT_FILE).replace(/\\/g, '/')
    + ' (' + nodes.length + ' nodes, ' + relationships.length + ' relationships, from ' + files.length + ' source files).');
}

build();
