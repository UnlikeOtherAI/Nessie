import { strict as assert } from 'node:assert';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isLegacyExecutorUiFile, rawUiCandidates } from './report-raw-ui-strings.mjs';

test('legacy computer copy exemptions name existing files rather than directories', () => {
  assert.equal(isLegacyExecutorUiFile('components/features/executors/ExecutorLocalMcpPanel.tsx'), true);
  assert.equal(isLegacyExecutorUiFile('components\\features\\executors\\ExecutorLocalMcpPanel.tsx'), true);
  assert.equal(isLegacyExecutorUiFile('components/features/executors/NewComputerPanel.tsx'), false);
  assert.equal(isLegacyExecutorUiFile('pages/ExecutorNewPage.tsx'), false);
  assert.equal(isLegacyExecutorUiFile('pages/ConnectedMailPage.tsx'), false);
});

test('finds multiline and nested JSX copy and visible attributes', () => {
  const source = `
    export const Page = () => <div>
      <p>No projects yet. <a>Open Docs</a> to create a space.</p>
      <button aria-label="Open the project menu">Go</button>
      <Input placeholder="Search all projects" />
    </div>
  `;
  assert.deepEqual(
    rawUiCandidates('Page.tsx', source).map((candidate) => candidate.value),
    ['No projects yet.', 'Open Docs', 'to create a space.', 'Open the project menu', 'Go', 'Search all projects'],
  );
});

test('ignores protocol examples and code while retaining real controls', () => {
  const source = `
    export const Page = () => <div>
      <code>nessie-executor connect --state-dir</code>
      <Input placeholder="Europe/London" />
      <Input placeholder="https://example.com" />
      <span aria-hidden="true">Aa</span>
      <button>Save</button>
    </div>
  `;
  assert.deepEqual(rawUiCandidates('Page.tsx', source).map((candidate) => candidate.value), ['Save']);
});

test('finds conditional copy and interpolated labels in JSX expressions', () => {
  const source = `
    export const Page = ({ busy, name, amount }) => <div>
      <button aria-label={busy ? 'Saving now' : \`Save \${name}\`}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      <span>{\`Used \${amount} credits\`}</span>
      <span>{\`· \${amount}\`}</span>
    </div>
  `;
  assert.deepEqual(
    rawUiCandidates('Page.tsx', source).map((candidate) => candidate.value),
    ['Saving now', 'Save {{value}}', 'Saving…', 'Save', 'Used {{value}} credits'],
  );
});


test('CLI rejects untranslated copy and accepts catalog keys on the current platform', t => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'nessie-raw-ui-'));
  const sourceRoot = join(fixtureRoot, 'admin', 'src');
  mkdirSync(sourceRoot, { recursive: true });
  const page = join(sourceRoot, 'Page.tsx');
  t.after(() => {
    unlinkSync(page);
    rmdirSync(sourceRoot);
    rmdirSync(join(fixtureRoot, 'admin'));
    rmdirSync(fixtureRoot);
  });
  const script = fileURLToPath(new URL('./report-raw-ui-strings.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, '--check'], {
    cwd: fixtureRoot, encoding: 'utf8', windowsHide: true,
  });
  writeFileSync(page, 'export const Page = () => <button>Save project</button>;');
  const refused = run();
  assert.equal(refused.status, 1, refused.stderr || refused.stdout);
  assert.match(refused.stdout, /Raw UI string audit: 1 candidate/);
  assert.match(refused.stdout, /Save project/);
  writeFileSync(page, "export const Page = () => <button>{t('button.save')}</button>;");
  const accepted = run();
  assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);
  assert.match(accepted.stdout, /Raw UI string audit: 0 candidate/);
});
