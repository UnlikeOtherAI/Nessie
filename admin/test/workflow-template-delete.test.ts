import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'

import { WorkflowTemplateDetail } from '../src/components/features/workflows/WorkflowTemplateDetail.js'
import type {
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../src/lib/api-client.js'
import { catalogs } from './support/catalogs.js'
import { createTestLocalization } from './support/localization-assertions.js'
import { openOverlayIn } from './support/overlay-host.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
const testI18n = await createTestLocalization('en-GB')

const TEMPLATE_ID = '00000000-0000-4000-8000-000000000401'
const ORG_ID = '00000000-0000-4000-8000-000000000402'
const INSTALLATION_ID = '00000000-0000-4000-8000-000000000403'
const TIMESTAMP = '2026-12-20T12:00:00.000Z'

const makeTemplate = (
  overrides: Partial<WorkflowTemplateRecord> = {},
): WorkflowTemplateRecord => ({
  bindingSchema: {},
  createdAt: TIMESTAMP,
  createdByActorId: 'user-1',
  createdByActorType: 'user',
  description: 'Draft workflow',
  graph: { steps: [{ id: 'step-1', title: 'Start', type: 'trigger' }] },
  id: TEMPLATE_ID,
  installationSummary: { active: 0, total: 0 },
  name: 'Draft Cleanup',
  organizationId: ORG_ID,
  requiredEnvironmentTemplateIds: [],
  triggers: {},
  updatedAt: TIMESTAMP,
  variableSchema: {},
  version: 1,
  ...overrides,
})

const makeInstallation = (): WorkflowInstallationRecord => ({
  active: true,
  config: {},
  createdAt: TIMESTAMP,
  createdByActorId: 'user-1',
  createdByActorType: 'user',
  id: INSTALLATION_ID,
  organizationId: ORG_ID,
  resolvedBindings: {},
  status: 'active',
  updatedAt: TIMESTAMP,
  workflowTemplateId: TEMPLATE_ID,
  workflowTemplateVersion: 1,
})

const mountDetail = async (options: {
  installations?: WorkflowInstallationRecord[]
  template?: WorkflowTemplateRecord
} = {}) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'http://localhost/admin/automations?tab=workflows',
  })
  const domGlobals = {
    document: dom.window.document,
    Element: dom.window.Element,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const deletedPaths: string[] = []
  let onDeletedCount = 0
  const unavailable = async () => {
    throw new Error('unexpected API call')
  }
  const apiClient = {
    delete: async (path: string) => {
      deletedPaths.push(path)
      return undefined as never
    },
    get: unavailable,
    patch: unavailable,
    post: unavailable,
    put: unavailable,
  } as ApiClient

  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  await act(async () => {
    root.render(
      h(
        I18nextProvider,
        { i18n: testI18n },
        h(
          QueryClientProvider,
          { client: queryClient },
          h(
            ApiClientProvider,
            { client: apiClient },
            h(WorkflowTemplateDetail, {
              canEdit: true,
              installations: options.installations ?? [],
              isInstalling: false,
              onDeleted: () => {
                onDeletedCount += 1
              },
              onEdit: () => undefined,
              onInstall: () => undefined,
              onSelectInstallation: () => undefined,
              template: options.template ?? makeTemplate(),
            }),
          ),
        ),
      ),
    )
  })

  const click = async (target: HTMLElement) => {
    await act(async () => {
      target.dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }),
      )
    })
  }

  return {
    click,
    deleteButton: () =>
      container.querySelector('[data-testid="workflow-template-delete"]') as HTMLButtonElement,
    deletedPaths: () => deletedPaths,
    document: dom.window.document,
    onDeletedCount: () => onDeletedCount,
    unmount: async () => {
      await act(async () => {
        root.unmount()
      })
      container.remove()
      queryClient.clear()
      for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('draft workflow delete requires destructive confirmation before calling DELETE and notifying onDeleted', async () => {
  const view = await mountDetail()
  try {
    const deleteButton = view.deleteButton()
    assert.ok(deleteButton, 'delete button renders')
    assert.equal(deleteButton.disabled, false)
    assert.equal(deleteButton.textContent, 'Delete')

    await view.click(deleteButton)
    assert.deepEqual(view.deletedPaths(), [], 'opening confirm does not delete yet')

    const overlay = openOverlayIn(view.document)
    assert.match(overlay.textContent ?? '', /Delete “Draft Cleanup”\?/)
    const cancelButton = overlay.querySelector('[data-testid="confirm-dialog-cancel"]') as HTMLElement
    await view.click(cancelButton)
    assert.deepEqual(view.deletedPaths(), [], 'cancel does not delete')
    assert.equal(view.onDeletedCount(), 0)

    await view.click(deleteButton)
    const reopened = openOverlayIn(view.document)
    const confirmButton = reopened.querySelector('[data-testid="confirm-dialog-confirm"]') as HTMLElement
    assert.match(confirmButton.className, /admin-button-danger/)
    await view.click(confirmButton)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    assert.deepEqual(view.deletedPaths(), [`/api/v1/workflows/${TEMPLATE_ID}`])
    assert.equal(view.onDeletedCount(), 1)
  } finally {
    await view.unmount()
  }
})

test('installed workflows disable the delete button with an explanatory tooltip', async () => {
  const fromList = await mountDetail({ installations: [makeInstallation()] })
  try {
    const button = fromList.deleteButton()
    assert.equal(button.disabled, true)
    assert.equal(button.title, 'Installed workflows cannot be deleted.')
    await fromList.click(button)
    assert.equal(fromList.document.querySelector('[data-testid="confirm-dialog-confirm"]'), null)
    assert.deepEqual(fromList.deletedPaths(), [])
  } finally {
    await fromList.unmount()
  }

  const fromSummary = await mountDetail({
    installations: [],
    template: makeTemplate({ installationSummary: { active: 1, total: 1 } }),
  })
  try {
    const button = fromSummary.deleteButton()
    assert.equal(button.disabled, true)
    assert.equal(button.title, 'Installed workflows cannot be deleted.')
  } finally {
    await fromSummary.unmount()
  }
})

test('workflow deletion strings exist across all seven admin locales', () => {
  const requiredKeys = [
    'delete',
    'deleting',
    'deleteWorkflowQuestion',
    'deleteWorkflowBody',
    'deleteWorkflowError',
    'deleteInstalledDisabled',
  ] as const

  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const) {
    const catalog = catalogs[locale].workflows as Record<string, unknown>
    for (const key of requiredKeys) {
      assert.equal(
        typeof catalog[key],
        'string',
        `expected workflows.${key} in locale ${locale}`,
      )
      assert.ok(
        (catalog[key] as string).trim().length > 0,
        `expected non-empty workflows.${key} in locale ${locale}`,
      )
    }
  }
})
