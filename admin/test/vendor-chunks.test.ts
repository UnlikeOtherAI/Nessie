import assert from 'node:assert/strict'
import test from 'node:test'

import { createChunkGroups } from '../vite.config.js'

type Graph = Record<string, { isEntry: boolean; importedIds: string[] }>
const metaFor = (graph: Graph) => ({
  getModuleIds: () => Object.keys(graph)[Symbol.iterator](),
  getModuleInfo: (id: string) => graph[id] ?? null,
})

// A module graph shaped like the admin's: the entry statically reaches React,
// a shared library, a stylesheet and one en-GB namespace a helper reads as
// fallback text, while an editor and a locale catalogue load lazily.
const graph: Graph = {
  '/app/src/main.tsx': {
    isEntry: true,
    importedIds: [
      '/app/node_modules/.pnpm/react@19/node_modules/react/index.js', '/app/node_modules/zod/index.js',
      '/app/node_modules/react-grid-layout/css/styles.css', '/app/src/facades/forms/form-errors.ts',
    ],
  },
  '/app/node_modules/.pnpm/react@19/node_modules/react/index.js': { isEntry: false, importedIds: [] },
  '/app/node_modules/zod/index.js': { isEntry: false, importedIds: ['/app/node_modules/zod/types.js'] },
  '/app/node_modules/zod/types.js': { isEntry: false, importedIds: [] },
  '/app/node_modules/react-grid-layout/css/styles.css': { isEntry: false, importedIds: [] },
  '/app/src/facades/forms/form-errors.ts': { isEntry: false, importedIds: ['/app/src/i18n/locales/en-GB/common.json'] },
  '/app/src/i18n/locales/en-GB/common.json': { isEntry: false, importedIds: [] },
  '/app/src/i18n/locales/cs/catalog.ts': { isEntry: false, importedIds: ['/app/src/i18n/locales/cs/common.json'] },
  '/app/src/i18n/locales/cs/common.json': { isEntry: false, importedIds: [] },
  '/app/src/pages/Editor.tsx': { isEntry: false, importedIds: ['/app/node_modules/@puckeditor/core/index.js'] },
  '/app/node_modules/@puckeditor/core/index.js': { isEntry: false, importedIds: [] },
}

test('vendor chunks take only third-party code an entry loads eagerly', () => {
  const chunkFor = createChunkGroups()
  const meta = metaFor(graph)
  assert.equal(chunkFor('/app/node_modules/.pnpm/react@19/node_modules/react/index.js', meta), 'vendor-react')
  assert.equal(chunkFor('/app/node_modules/zod/types.js', meta), 'vendor')
  assert.equal(chunkFor('/app/src/main.tsx', meta), undefined)
  // A third-party stylesheet keeps its place in the entry's cascade.
  assert.equal(chunkFor('/app/node_modules/react-grid-layout/css/styles.css', meta), undefined)
  // Forcing a route-only editor into a chunk the entry imports would make it eager.
  assert.equal(chunkFor('/app/node_modules/@puckeditor/core/index.js', meta), undefined)
})

test('eager locale text gets a leaf chunk, and lazy catalogues keep their own', () => {
  const chunkFor = createChunkGroups()
  const meta = metaFor(graph)
  assert.equal(chunkFor('/app/src/i18n/locales/en-GB/common.json', meta), 'locale-fallbacks')
  assert.equal(chunkFor('/app/src/i18n/locales/cs/common.json', meta), undefined)
  assert.equal(chunkFor('/app/src/i18n/locales/cs/catalog.ts', meta), undefined)
})

test('a Windows module path is classified the same way', () => {
  const chunkFor = createChunkGroups()
  assert.equal(chunkFor('C:\\app\\node_modules\\react-dom\\client.js', metaFor({
    'C:\\app\\src\\main.tsx': { isEntry: true, importedIds: ['C:\\app\\node_modules\\react-dom\\client.js'] },
    'C:\\app\\node_modules\\react-dom\\client.js': { isEntry: false, importedIds: [] },
  })), 'vendor-react')
})
