import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
const forbiddenNames = tracked.filter((name) => /(^|\/)\.env($|\.)/.test(name) && !name.endsWith('.env.example'));
const suspicious = /(sk-[A-Za-z0-9_-]{20,}|service[_-]?role(?:_key)?\s*[:=]\s*['"]?(?:eyJ|sb_secret_)[A-Za-z0-9_.-]{12,}|OPENAI_API_KEY\s*=\s*sk-[A-Za-z0-9_-]{20,})/i;
const suspiciousFiles = [];

for (const file of tracked.filter((name) => !/\.(png|jpe?g|xlsx|pdf)$/i.test(name))) {
  try {
    const content = readFileSync(file, 'utf8');
    if (suspicious.test(content) && !file.endsWith('.env.example')) suspiciousFiles.push(file);
  } catch { /* Ignore binary or inaccessible files. */ }
}

if (forbiddenNames.length || suspiciousFiles.length) {
  console.error('Potential secret exposure detected:', [...forbiddenNames, ...suspiciousFiles]);
  process.exit(1);
}

console.log('No tracked environment files or obvious secret tokens detected.');
