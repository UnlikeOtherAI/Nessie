import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { WorkflowDesignerHeader } from '../src/components/features/workflow-designer/WorkflowDesignerHeader.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('templateSummary pluralizes singular and plural step counts across all 7 locales', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n.js')

  const cases: Array<{ locale: string; count: number; expectedFragment: string }> = [
    { locale: 'en-US', count: 1, expectedFragment: 'v1 · 1 step · updated today' },
    { locale: 'en-US', count: 2, expectedFragment: 'v1 · 2 steps · updated today' },
    { locale: 'en-GB', count: 1, expectedFragment: 'v1 · 1 step · updated today' },
    { locale: 'en-GB', count: 3, expectedFragment: 'v1 · 3 steps · updated today' },
    { locale: 'cs', count: 1, expectedFragment: 'v1 · 1 krok · aktualizováno today' },
    { locale: 'cs', count: 2, expectedFragment: 'v1 · 2 kroky · aktualizováno today' },
    { locale: 'cs', count: 5, expectedFragment: 'v1 · 5 kroků · aktualizováno today' },
    { locale: 'de', count: 1, expectedFragment: 'v1 · 1 Schritt · aktualisiert today' },
    { locale: 'de', count: 2, expectedFragment: 'v1 · 2 Schritte · aktualisiert today' },
    { locale: 'es', count: 1, expectedFragment: 'v1 · 1 paso · actualizado today' },
    { locale: 'es', count: 2, expectedFragment: 'v1 · 2 pasos · actualizado today' },
    { locale: 'fr', count: 1, expectedFragment: 'v1 · 1 étape · mise à jour today' },
    { locale: 'fr', count: 2, expectedFragment: 'v1 · 2 étapes · mise à jour today' },
    { locale: 'it', count: 1, expectedFragment: 'v1 · 1 passaggio · aggiornato today' },
    { locale: 'it', count: 2, expectedFragment: 'v1 · 2 passaggi · aggiornato today' },
  ]

  for (const entry of cases) {
    await i18n.changeLanguage(entry.locale)
    await i18n.loadNamespaces(['workflows'])
    const rendered = i18n.t('templateSummary', {
      ns: 'workflows',
      version: 1,
      count: entry.count,
      date: 'today',
    })
    assert.equal(rendered, entry.expectedFragment, `locale ${entry.locale} count=${entry.count}`)
  }

  await i18n.changeLanguage('en-GB')
})

test('WorkflowDesignerHeader renders saveError in a visible role="alert" notice and hides Create workflow once created', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n.js')
  await i18n.changeLanguage('en-US')
  await i18n.loadNamespaces(['workflows', 'common'])

  const baseProps: Parameters<typeof WorkflowDesignerHeader>[0] = {
    hasWorkflowToSave: true,
    isSavingWorkflow: false,
    isWorkflowTemplateLoading: false,
    onBack: () => undefined,
    onCreate: () => undefined,
    onKeepMine: () => undefined,
    onTakeTheirs: () => undefined,
    onTestRun: () => undefined,
    onWorkflowNameChange: () => undefined,
    saveError: null,
    saveMessage: null,
    testRunState: 'idle',
    versionConflict: false,
    workflowName: 'My workflow',
    workflowTemplateId: undefined,
  }

  const renderHeader = (overrides: Partial<Parameters<typeof WorkflowDesignerHeader>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/admin/automations/workflows/designer'] },
        createElement(
          I18nextProvider,
          { i18n },
          createElement(WorkflowDesignerHeader, { ...baseProps, ...overrides }),
        ),
      ),
    )

  const errorHtml = renderHeader({ saveError: 'Transform step requires an expression.' })
  assert.match(errorHtml, /role="alert"/)
  assert.match(errorHtml, /data-testid="workflow-designer-error"/)
  assert.match(errorHtml, /Transform step requires an expression\./)
  assert.match(errorHtml, /Create workflow/)

  const savedHtml = renderHeader({ workflowTemplateId: 'wf-123' })
  assert.doesNotMatch(savedHtml, /data-testid="workflow-designer-error"/)
  assert.doesNotMatch(savedHtml, /Create workflow/)
  assert.match(savedHtml, /Saved workflow/)
})
