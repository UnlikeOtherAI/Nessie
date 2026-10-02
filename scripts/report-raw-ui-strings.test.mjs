import { strict as assert } from 'node:assert';
import test from 'node:test';

import { isLegacyExecutorUiFile, rawUiCandidates } from './report-raw-ui-strings.mjs';

test('legacy computer copy exemptions name existing files rather than directories', () => {
  assert.equal(isLegacyExecutorUiFile('components/features/executors/ExecutorCodingSessions.tsx'), true);
  assert.equal(isLegacyExecutorUiFile('components\\features\\executors\\ExecutorCodingSessions.tsx'), true);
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
      <code>nessie-executor local-inference-confirm --challenge</code>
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
