import { strict as assert } from 'node:assert';
import test from 'node:test';

import { isImageInput, isWindowsNative, scopesForFiles } from './ci-scope.mjs';

test('Windows-native scope includes every shipped Windows source tree', () => {
  for (const file of [
    'desktop/src-tauri/src/lib.rs',
    'executor/service-windows/src/main.rs',
    'executor/packaging/windows/nessie-executor.wxs',
    'executor/guest/kernel/PIN',
    'packages/executor-console/main.js',
    'assets/icon-1024.png',
  ]) {
    assert.equal(isWindowsNative(file), true, file);
  }
});

test('Windows-native scope leaves unrelated product code to its own checks', () => {
  for (const file of [
    'admin/src/App.tsx',
    'api/src/routes/projects.ts',
    'packages/runtime/src/index.ts',
    'docs/running-the-apps/windows-desktop.md',
  ]) {
    assert.equal(isWindowsNative(file), false, file);
  }
});

test('admin source runs its own tests and image without server suites', () => {
  const scope = scopesForFiles(['admin/src/pages/Home.tsx']);
  assert.equal(scope.test_other, true);
  assert.equal(scope.test_api, false);
  assert.equal(scope.test_worker, false);
  assert.equal(scope.smoke, false);
  assert.equal(scope.upgrade, false);
  assert.equal(scope.image_admin, true);
  assert.equal(scope.image_app, false);
  assert.equal(scope.image_web, false);
});

test('shared package changes run every dependent test group and image', () => {
  const scope = scopesForFiles(['packages/runtime/src/index.ts']);
  for (const key of ['test_api', 'test_worker', 'test_other', 'smoke',
    'image_app', 'image_admin', 'image_web']) assert.equal(scope[key], true, key);
});

test('API and worker changes keep their dependent test paths', () => {
  const api = scopesForFiles(['api/src/index.ts']);
  assert.equal(api.test_api, true);
  assert.equal(api.test_worker, false);
  assert.equal(api.smoke, true);
  assert.equal(api.upgrade, true);
  const worker = scopesForFiles(['worker/src/index.ts']);
  assert.equal(worker.test_api, true); // API depends on @nessie/worker.
  assert.equal(worker.test_worker, true);
  assert.equal(worker.smoke, true);
  const schema = scopesForFiles(['api/prisma/schema.prisma']);
  assert.equal(schema.test_worker, true);
  assert.equal(schema.image_admin, true);
});

test('workspace manifests affect each image install; docs affect none', () => {
  for (const name of ['app', 'admin', 'web']) {
    assert.equal(isImageInput(name, 'mobile/package.json'), true, name);
  }
  const docs = scopesForFiles(['docs/standards/testing.md']);
  assert.equal(docs.code, false);
  assert.equal(docs.test_api, false);
  assert.equal(docs.test_worker, false);
  assert.equal(docs.test_other, false);
  assert.equal(docs.image_app, false);
});

test('root and main full runs retain every check', () => {
  const scope = scopesForFiles(['scripts/ci-scope.mjs'], true);
  for (const [key, enabled] of Object.entries(scope)) assert.equal(enabled, true, key);
});
