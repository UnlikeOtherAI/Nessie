import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { WorkflowDesignerHeader } from '../src/components/features/workflow-designer/WorkflowDesignerHeader.js'
import { WorkflowNodeConfigFields } from '../src/components/features/workflow-designer/WorkflowNodeConfigFields.js'
import { WorkflowTemplateDetail } from '../src/components/features/workflows/WorkflowTemplateDetail.js'
import { extractWorkflowSaveError, retryableWorkflowSave } from '../src/facades/workflows/save-error.js'
import { workflowKeys } from '../src/facades/workflows/keys.js'
import { buildWorkflowGraph, WorkflowCanvasStructureError } from '../src/lib/workflow-designer/graph-serialization.js'
import {
  buildWorkflowSampleTree, previewWorkflowJmespath, workflowSampleContext,
} from '../src/lib/workflow-designer/jmespath-preview.js'
import {
  buildValidatedWorkflowPayload,
  validateWorkflowCanvasNodes,
} from '../src/lib/workflow-designer/validate-nodes.js'
import type { WorkflowCanvasNode } from '../src/lib/workflow-designer/types.js'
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
  assert.doesNotMatch(errorHtml, />Retry</)

  const retryHtml = renderHeader({
    workflowTemplateId: 'wf-123', saveError: 'Connection lost', onRetrySave: () => undefined,
  })
  assert.match(retryHtml, />Retry</)
  assert.doesNotMatch(retryHtml, /Saved workflow/)

  const conflictHtml = renderHeader({ workflowTemplateId: 'wf-123', versionConflict: true })
  assert.match(conflictHtml, /data-testid="workflow-designer-conflict"/)
  assert.match(conflictHtml, /role="alert"/)
  assert.match(conflictHtml, /Somebody else saved this workflow/)
  assert.match(conflictHtml, />Take theirs</)
  assert.match(conflictHtml, />Keep mine</)
  assert.doesNotMatch(conflictHtml, /Saved workflow|page-header-eyebrow/)

  const savedHtml = renderHeader({ workflowTemplateId: 'wf-123' })
  assert.doesNotMatch(savedHtml, /data-testid="workflow-designer-error"/)
  assert.doesNotMatch(savedHtml, /Create workflow/)
  assert.match(savedHtml, /Saved workflow/)
})

test('workflow retry is for an uncertain transport result, not a rejected graph or stale version', () => {
  for (const status of [0, 408, 429, 500, 503]) {
    assert.equal(retryableWorkflowSave(new ApiClientError('Temporary', undefined, status)), true)
  }
  for (const status of [400, 401, 403, 404, 409, 422]) {
    assert.equal(retryableWorkflowSave(new ApiClientError('Refused', undefined, status)), false)
  }
  assert.equal(retryableWorkflowSave(new TypeError('Failed to fetch')), true)
})

const sampleNode = (
  id: string,
  type: WorkflowCanvasNode['type'],
  extra: Partial<WorkflowCanvasNode> = {},
): WorkflowCanvasNode => ({
  config: {},
  id,
  label: id,
  sourceId: id,
  type,
  x: 0,
  y: 0,
  ...extra,
})

test('a picked transform field resolves against recorded outputs in the same scope as a run', () => {
  const outputs = { 'read-feed': { result: [{ title: 'Release' }] }, score: 12 }
  const context = workflowSampleContext(outputs)
  assert.ok(context)
  const root = buildWorkflowSampleTree('read-feed', outputs['read-feed'], context.relative)
  const title = root.children?.[0]?.children?.[0]?.children?.[0]
  assert.ok(title)
  assert.equal(title.expression, 'steps."read-feed".output.result[0].title')
  assert.deepEqual(previewWorkflowJmespath(title.expression, context.document), { kind: 'value', value: 'Release' })
  assert.deepEqual(previewWorkflowJmespath('steps.score.output', context.document), { kind: 'value', value: 12 })

  const narrowed = workflowSampleContext(outputs, '{{ steps.read-feed.output.result.0 }}')
  assert.ok(narrowed)
  assert.deepEqual(Object.keys(narrowed.outputs), ['read-feed'])
  const branch = buildWorkflowSampleTree('read-feed', narrowed.outputs['read-feed'], narrowed.relative)
  assert.equal(branch.expression, '@')
  assert.equal(branch.children?.[0]?.expression, 'title')
  assert.deepEqual(previewWorkflowJmespath('title', narrowed.document), { kind: 'value', value: 'Release' })
  for (const source of ['{{steps.unknown.output}}', '{{workflow.input}}', '{{steps.read-feed.output.missing}}']) {
    assert.equal(workflowSampleContext(outputs, source), null)
  }
})

test('clearing Source on a loaded transform keeps unrelated input and removes the old binding', () => {
  const source = '{{steps.fetch.output}}'
  const rawStepInput = { source, custom: true }
  const transform = (config: Record<string, unknown>): Record<string, unknown> | undefined => buildWorkflowGraph([
    sampleNode('pick', 'transform', { rawStepInput, config: { expression: 'result', ...config } }),
  ], []).steps[0]!.input
  assert.equal(transform({ source })?.source, source)
  const cleared = transform({})
  assert.equal(cleared?.custom, true)
  assert.ok(cleared && !Object.hasOwn(cleared, 'source'))
  assert.equal(rawStepInput.source, source)
})

test('workflow designer validation surfaces missing transform expression and disconnected steps with owning nodeId', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n.js')
  await i18n.changeLanguage('en-US')
  await i18n.loadNamespaces(['workflows'])

  const missingExpr = validateWorkflowCanvasNodes({
    nodes: [
      sampleNode('trigger-1', 'trigger', { label: 'Manual trigger', sourceId: 'manual' }),
      sampleNode('transform-1', 'transform', { label: 'Reshape payload', sourceId: 'transform' }),
    ],
  })
  assert.ok(missingExpr)
  assert.equal(missingExpr.nodeId, 'transform-1')
  assert.match(missingExpr.message, /Reshape payload/)
  assert.match(missingExpr.message, /Expression/)

  const triggerOnly = validateWorkflowCanvasNodes({
    nodes: [sampleNode('trigger-1', 'trigger', { sourceId: 'manual' })],
  })
  assert.ok(triggerOnly)
  assert.equal(triggerOnly.nodeId, undefined)

  let caughtDisconnected: unknown
  try {
    buildValidatedWorkflowPayload({
      connections: [],
      loadedStepOrder: [],
      nodes: [
        sampleNode('step-a', 'tool', { config: { toolName: 'state_get' }, label: 'Step A', sourceId: 'state_get' }),
        sampleNode('step-b', 'tool', { config: { toolName: 'state_put' }, label: 'Step B', sourceId: 'state_put' }),
      ],
      preservedSteps: [],
      workflowName: 'Disconnected workflow',
    })
  } catch (error) {
    caughtDisconnected = error
  }
  assert.ok(caughtDisconnected instanceof WorkflowCanvasStructureError)
  assert.equal(caughtDisconnected.nodeId, 'step-a')

  const invalidServerError = Object.assign(new Error('Transform step "Reshape" is missing expression.'), {
    code: 'WORKFLOW_TEMPLATE_INVALID',
  })
  assert.equal(
    extractWorkflowSaveError(invalidServerError, 'Fallback'),
    'Transform step "Reshape" is missing expression.',
  )
})

test('WorkflowTemplateDetail does not duplicate the column workflow title and step-samples key is isolated from template invalidation', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n.js')
  await i18n.changeLanguage('en-US')
  await i18n.loadNamespaces(['workflows', 'common'])

  const detail = createElement(WorkflowTemplateDetail, {
    installations: [],
    isInstalling: false,
    onEdit: () => undefined,
    onInstall: () => undefined,
    onSelectInstallation: () => undefined,
    template: {
      createdAt: '2026-12-20T10:00:00.000Z',
      graph: { steps: [{ id: 's1', title: 'Fetch', type: 'tool' }] },
      id: 'wf-1',
      name: 'Daily Digest',
      organizationId: 'org-1',
      updatedAt: '2026-12-20T10:00:00.000Z',
      version: 1,
    },
  })
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ApiClientProvider, { client: createApiClient({ baseUrl: '' }) },
        createElement(I18nextProvider, { i18n }, detail))),
  )

  assert.doesNotMatch(html, /<h2[^>]*>[\s\S]*Daily Digest/)
  assert.match(html, /v1 · 1 step · updated/)

  const samplesKey = workflowKeys.templateStepSamples('wf-1')
  assert.notEqual(samplesKey[0], workflowKeys.templates[0])
  assert.notEqual(samplesKey[0], workflowKeys.template('wf-1')[0])
})

test('a Message Send step has a channel picker and a message field, not only Advanced JSON', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n.js')
  await i18n.changeLanguage('en-GB')
  await i18n.loadNamespaces(['workflows'])

  const render = (config: Record<string, unknown>) =>
    renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(WorkflowNodeConfigFields, {
        channels: [
          { id: 'channel-1', label: 'Releases', viewerCanPost: true },
          { id: 'channel-2', label: 'Not joined', viewerCanPost: false },
          { adminOnlyPosting: true, id: 'channel-3', label: 'Announcements', viewerCanPost: true },
          { id: 'channel-4', label: 'Assistant', systemChannelType: 'personal_assistant', viewerCanPost: true },
        ] as never,
        config,
        node: {
          config, id: 'announce', label: 'Message Send', sourceId: 'message_send',
          type: 'tool', x: 0, y: 0,
        },
        onConfigPatch: () => undefined,
      })),
    )

  const empty = render({ toolName: 'message_send' })
  assert.match(empty, /<option value="channel-1">Releases<\/option>/)
  assert.match(empty, /<textarea/)
  assert.match(empty, /Message steps need a channel\. The run fails without one\./)

  const filled = render({ body: 'Deploy finished', channelId: 'channel-1', toolName: 'message_send' })
  assert.match(filled, />Deploy finished<\/textarea>/)
  assert.doesNotMatch(filled, /Message steps need a channel/)

  // Only rooms a run the person starts can post to are offered.
  assert.doesNotMatch(empty, /Not joined|Announcements|Assistant/)

  // A saved room that is no longer offered stays the value and says why.
  const unjoined = render({ body: 'x', channelId: 'channel-2', toolName: 'message_send' })
  assert.match(unjoined, /<option[^>]*value="channel-2"[^>]*selected=""[^>]*>Not joined<\/option>/)
  assert.match(unjoined, /You cannot post in this channel/)
  const deleted = render({ body: 'x', channelId: 'channel-gone', toolName: 'message_send' })
  assert.match(deleted, /<option[^>]*value="channel-gone"[^>]*selected=""[^>]*>Unavailable channel<\/option>/)
  assert.match(deleted, /This channel is no longer available/)
})
