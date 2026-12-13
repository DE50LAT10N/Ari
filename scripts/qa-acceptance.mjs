/** Acceptance gates for the primary single-agent/service architecture. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.agents', 'evals');
fs.mkdirSync(out, { recursive: true });
const gates = [
  { id: 'smoke', args: ['scripts/smoke-check.mjs'], scope: 'Manifest versions, production build, complete unit suite and sprites' },
  { id: 'services', args: ['--test', 'tests/services/domain.test.mjs', 'tests/services/http.test.mjs'], scope: 'Independent HTTP processes, idempotency, references, timestamps, autonomous events, restart and snapshots' },
  { id: 'agent-ui', args: ['scripts/test-agent-ui.mjs'], scope: 'Real React chat/planner, synthetic model, HTTP tools, focus projection, ratings and ZIP export/reset/restore' },
];
const results = [];
for (const gate of gates) {
  const result = spawnSync(process.execPath, gate.args, { cwd: root, encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  fs.writeFileSync(path.join(out, `qa-${gate.id}.log`), `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error?.message ?? ''}`, 'utf8');
  const status = result.status === 0 ? 'pass' : 'fail';
  results.push({ ...gate, status });
  console.log(`[${status}] ${gate.id}: ${gate.scope}`);
}
const report = [
  '# Ari acceptance report', '',
  `Generated: ${new Date().toISOString()}`, '',
  'The primary runtime is AgentChatPanel → companionAgent → tool gateway → independent memory/productivity services.',
  'Legacy keyword classifiers, local response fallbacks and proactive grace-period source patterns are not acceptance requirements for this runtime.', '',
  '| Gate | Status | Verified scope |', '|---|---|---|',
  ...results.map(result => `| ${result.id} | ${result.status} | ${result.scope} |`), '',
  'Detailed command output is saved locally under .agents/evals/qa-*.log.', '',
  'The UI gate uses synthetic model responses. Live model traces are recorded separately by eval:agent; passing these gates is not a semantic score for every generated reply.', '',
  'Manual checks still required: native Windows interactions and voice, GigaChat, installed NSIS application with separately deployed services, prolonged everyday use.', '',
];
fs.writeFileSync(path.join(root, 'docs', 'QA_ACCEPTANCE_REPORT.md'), report.join('\n'), 'utf8');
if (results.some(result => result.status === 'fail')) process.exitCode = 1;