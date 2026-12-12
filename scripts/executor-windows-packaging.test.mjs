// These workflows still build the pinned companion for Desktop. Their tool
// setup is Nessie's responsibility; public installer tests read only public
// build inputs, so contributors need no private checkout.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflow = name => readFile(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');

test('Nessie Windows package builds install the pinned toolset and its UI extension', async () => {
  for (const name of ['desktop-ci.yml', 'desktop-windows.yml']) {
    const source = await workflow(name);
    assert.ok(source.includes('wix extension add --global WixToolset.UI.wixext/'), `${name}: UI extension`);
    assert.ok(source.includes('dotnet tool install --global wix --version'), `${name}: WiX toolset`);
  }
  const release = await workflow('desktop-windows.yml');
  assert.ok(release.includes('WIX_VERSION: "5.0.2"'));
  assert.ok(release.includes("-replace '^(desktop-)?v', ''"));
});
