import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  captureWarmInstall,
  computeWorkspaceFingerprint,
  discoverWorkspacePackages,
  parseWorkspacePatterns,
  restoreWarmInstall,
} from './builderella-install.mjs';

function makeWorkspace(root, { lockContent = 'lockfileVersion: 9.0\n', pkgVersion = '1.0.0' } = {}) {
  mkdirSync(join(root, 'api'), { recursive: true });
  mkdirSync(join(root, 'packages', 'schemas'), { recursive: true });
  writeFileSync(
    join(root, 'pnpm-workspace.yaml'),
    'packages:\n  - "api"\n  - "packages/*"\nnodeLinker: hoisted\n',
  );
  writeFileSync(join(root, 'pnpm-lock.yaml'), lockContent);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'root', private: true }));
  writeFileSync(
    join(root, 'api', 'package.json'),
    JSON.stringify({ name: '@nessie/api', version: pkgVersion }),
  );
  writeFileSync(
    join(root, 'packages', 'schemas', 'package.json'),
    JSON.stringify({ name: '@nessie/schemas', version: '1.0.0' }),
  );
}

test('parseWorkspacePatterns extracts literal and glob entries only from packages section', () => {
  const patterns = parseWorkspacePatterns([
    'packages:',
    '  - "api"',
    "  - 'packages/*'",
    '  - executor/packages/*',
    'nodeLinker: hoisted',
    'patchedDependencies:',
    '  - not-a-package',
  ].join('\n'));
  assert.deepEqual(patterns, ['api', 'packages/*', 'executor/packages/*']);
});

test('captureWarmInstall and restoreWarmInstall reuse root, sub-packages, .bin, and workspace links', () => {
  const base = mkdtempSync(join(tmpdir(), 'bella-install-test-'));
  try {
    const cacheDir = join(base, 'cache');
    const ws1 = join(base, 'ws1');
    const ws2 = join(base, 'ws2');
    makeWorkspace(ws1);
    makeWorkspace(ws2);

    // Simulate root hoisted node_modules populated inside the fixed cache
    mkdirSync(join(cacheDir, 'node_modules', 'shared-dep'), { recursive: true });
    writeFileSync(join(cacheDir, 'node_modules', '.modules.yaml'), 'nodeLinker: hoisted\n');
    writeFileSync(join(cacheDir, 'node_modules', 'shared-dep', 'index.js'), 'module.exports = 1;\n');

    // Simulate pnpm install outputs inside ws1/api/node_modules
    mkdirSync(join(ws1, 'api', 'node_modules', '@scope', 'nested'), { recursive: true });
    writeFileSync(join(ws1, 'api', 'node_modules', '@scope', 'nested', 'index.js'), 'module.exports = 2;\n');
    mkdirSync(join(ws1, 'api', 'node_modules', 'pngjs'), { recursive: true });
    writeFileSync(join(ws1, 'api', 'node_modules', 'pngjs', 'index.js'), 'module.exports = 3;\n');
    mkdirSync(join(ws1, 'api', 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(ws1, 'api', 'node_modules', '.bin', 'tool'), '#!/bin/sh\necho ok\n');
    mkdirSync(join(ws1, 'api', 'node_modules', '@nessie'), { recursive: true });
    symlinkSync(
      join(ws1, 'packages', 'schemas'),
      join(ws1, 'api', 'node_modules', '@nessie', 'schemas'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const pkgs1 = discoverWorkspacePackages(ws1);
    assert.deepEqual(pkgs1, ['api', 'packages/schemas']);
    const fp1 = computeWorkspaceFingerprint(ws1, pkgs1);
    assert.ok(fp1);

    const captured = captureWarmInstall({ workspaceRoot: ws1, cacheDir, packages: pkgs1, fingerprint: fp1 });
    assert.deepEqual(captured, { subPackages: 2, workspaceLinks: 1, binPackages: 1 });

    // Current workspace keeps working via symlink to cacheDir/sub/...
    assert.equal(lstatSync(join(ws1, 'api', 'node_modules', 'pngjs')).isSymbolicLink(), true);
    assert.equal(
      readFileSync(join(ws1, 'api', 'node_modules', 'pngjs', 'index.js'), 'utf8'),
      'module.exports = 3;\n',
    );

    // Second fresh workspace restores cleanly without running pnpm install
    const pkgs2 = discoverWorkspacePackages(ws2);
    const fp2 = computeWorkspaceFingerprint(ws2, pkgs2);
    assert.equal(fp2, fp1);

    const restored = restoreWarmInstall({ workspaceRoot: ws2, cacheDir, fingerprint: fp2 });
    assert.deepEqual(restored, { subPackages: 2, workspaceLinks: 1, binPackages: 1 });

    assert.equal(existsSync(join(ws2, 'node_modules', 'shared-dep', 'index.js')), true);
    assert.equal(
      readFileSync(join(ws2, 'api', 'node_modules', '@scope', 'nested', 'index.js'), 'utf8'),
      'module.exports = 2;\n',
    );
    assert.equal(existsSync(join(ws2, 'api', 'node_modules', '.bin', 'tool')), true);
    // Workspace link points into ws2's own packages/schemas, not ws1
    assert.equal(
      realpathSync(join(ws2, 'api', 'node_modules', '@nessie', 'schemas')),
      realpathSync(join(ws2, 'packages', 'schemas')),
    );
    // Sub-package realpath stays beneath cacheDir so Node can resolve hoisted root node_modules
    const subReal = realpathSync(join(ws2, 'api', 'node_modules', 'pngjs'));
    assert.ok(subReal.startsWith(realpathSync(cacheDir)));

    // Fingerprint changes when lockfile or workspace manifest changes
    makeWorkspace(ws2, { lockContent: 'lockfileVersion: 9.0\n# changed\n' });
    const fpChanged = computeWorkspaceFingerprint(ws2, pkgs2);
    assert.notEqual(fpChanged, fp1);
    assert.equal(restoreWarmInstall({ workspaceRoot: ws2, cacheDir, fingerprint: fpChanged }), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
