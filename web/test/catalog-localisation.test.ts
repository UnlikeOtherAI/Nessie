import assert from 'node:assert/strict'
import test from 'node:test'
import { loadNamespace, registerCatalogs } from '../src/i18n/catalog'

test('catalog loading uses the requested locale and refuses an absent translation', async () => {
  registerCatalogs({
    './locales/en-gb/sales.json': async () => ({ marker: 'English' }),
    './locales/cs/sales.json': async () => ({ marker: 'Czech' }),
    './locales/en-gb/crm.json': async () => ({ marker: 'English' }),
  })
  assert.deepEqual(await loadNamespace('cs', 'sales'), { marker: 'Czech' })
  await assert.rejects(loadNamespace('cs', 'crm'), /No crm catalog for cs/)
})
