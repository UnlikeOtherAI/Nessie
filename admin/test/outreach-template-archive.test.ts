import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

type OutreachTemplateLocale = {
  actions?: Record<string, string>
  archive?: Record<string, string>
}

test('TemplateScreen exposes archive and restore actions with a destructive confirmation dialog', () => {
  const screen = readSource('../src/components/features/comms/outreach-templates/TemplateScreen.tsx')
  assert.match(screen, /kind: 'menu'/)
  assert.match(screen, /id: 'archive'/)
  assert.match(screen, /id: 'restore'/)
  assert.match(screen, /<ConfirmDialog[\s\S]*destructive/)
  assert.match(screen, /patch: \{ archived: true \}/)
  assert.match(screen, /patch: \{ archived: false \}/)
  assert.match(screen, /const archived = template\.archivedAt !== null/)
  assert.match(screen, /const writable = canWrite && !archived/)
})

test('every locale defines outreach template archive and restore strings with matching placeholders', () => {
  for (const locale of LOCALES) {
    const catalog = JSON.parse(
      readSource(`../src/i18n/locales/${locale}/outreachTemplates.json`),
    ) as OutreachTemplateLocale
    for (const key of ['archive', 'cancel', 'more', 'restore']) {
      assert.equal(typeof catalog.actions?.[key], 'string', `${locale}: actions.${key}`)
      assert.ok((catalog.actions?.[key] ?? '').trim().length > 0, `${locale}: actions.${key} non-empty`)
    }
    for (const key of ['archivedNotice', 'body', 'failed', 'restoreFailed', 'title']) {
      assert.equal(typeof catalog.archive?.[key], 'string', `${locale}: archive.${key}`)
      assert.ok((catalog.archive?.[key] ?? '').trim().length > 0, `${locale}: archive.${key} non-empty`)
    }
    assert.match(catalog.archive?.title ?? '', /\{\{name\}\}/, `${locale}: archive.title keeps {{name}}`)
  }
})
