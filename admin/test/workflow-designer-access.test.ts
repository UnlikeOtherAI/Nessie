import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import type { ComponentProps, ContextType, ReactElement } from 'react'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

/**
 * Workflow authoring is owner/admin-only on the server. The Workflows tab
 * offers its doorway only to a viewer who may author, the designer shows the
 * refusal up front (no canvas, so no autosave) to one who may not, and a save
 * the server refuses anyway says what access is needed.
 */

const React = await import('react')
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { ShellStateProvider } = await import('../src/providers/ShellStateContext.js')
const { PhoneNavigationProvider } = await import('../src/layouts/admin-shell/PhoneNavigationProvider.js')
const { WorkflowDesignerAccessGate } = await import('../src/components/features/workflow-designer/WorkflowDesignerAccessGate.js')
const { WorkflowsListColumn } = await import('../src/components/features/workflows/WorkflowsListColumn.js')
const { extractWorkflowSaveError } = await import('../src/lib/workflow-designer/validate-nodes.js')

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const unavailable = async () => { throw new Error('unexpected API call') }
const apiClient = {
  delete: unavailable, get: unavailable, patch: unavailable, post: unavailable, put: unavailable,
} as ApiClient

const shellStateValue = {
  onCreateAgent: () => {},
  onCreateChannel: () => {},
  onLogout: () => {},
  onSelectAgent: () => {},
  openDrawer: () => {},
  controls: { team: null, account: null },
  shellItems: { items: [], handlers: {} }, rootItemsEnabled: false, teamLabel: '',
}

const session = (roleIds: string[]) => ({
  me: { user: { roleIds } } as unknown as MeResponse,
}) as unknown as ContextType<typeof AuthSessionContext>

/** A team admin who is not an organisation owner or admin has the `member` organisation role. */
const render = (roleIds: string[], child: ReactElement): string => renderToStaticMarkup(
  createElement(
    QueryClientProvider,
    { client: new QueryClient() },
    createElement(
      MemoryRouter,
      { initialEntries: ['/admin/automations/workflows/designer/new'] },
      createElement(
        AuthSessionContext.Provider,
        { value: session(roleIds) },
        createElement(
          ApiClientProvider,
          { client: apiClient },
          createElement(
            LocalBackProvider,
            null,
            createElement(
              ShellStateProvider,
              { value: shellStateValue },
              createElement(PhoneNavigationProvider, null, child),
            ),
          ),
        ),
      ),
    ),
  ),
)

const designerGate = () => createElement(
  WorkflowDesignerAccessGate,
  null,
  createElement('p', null, 'the editable canvas'),
)

test('the designer shows the access refusal, not the canvas, to a viewer who may not author', () => {
  const markup = render(['member'], designerGate())
  assert.match(markup, /data-testid="workflow-designer-access-required"/)
  assert.match(markup, /Owner or admin access required/)
  assert.match(markup, /<h1[^>]*>Workflow designer<\/h1>/)
  assert.doesNotMatch(markup, /the editable canvas/)
})

test('no session at all is also refused: the canvas waits for confirmed access', () => {
  const markup = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(
        MemoryRouter,
        null,
        createElement(
          AuthSessionContext.Provider,
          { value: { me: null } as unknown as ContextType<typeof AuthSessionContext> },
          createElement(
            LocalBackProvider,
            null,
            createElement(
              ShellStateProvider,
              { value: shellStateValue },
              createElement(PhoneNavigationProvider, null, designerGate()),
            ),
          ),
        ),
      ),
    ),
  )
  assert.doesNotMatch(markup, /the editable canvas/)
  assert.match(markup, /Owner or admin access required/)
})

test('an organisation owner or admin gets the designer', () => {
  for (const role of ['owner', 'admin']) {
    const markup = render([role], designerGate())
    assert.match(markup, /the editable canvas/)
    assert.doesNotMatch(markup, /Owner or admin access required/)
  }
})

const emptyList = {
  canNext: false,
  canPrevious: false,
  items: [],
  label: '',
  meta: undefined,
  onPageChange: () => {},
  onPageSizeChange: () => {},
  page: 1,
  pageCount: 1,
  pageSize: 25,
  query: { isError: false, isLoading: false, refetch: () => {} },
  total: undefined,
} as unknown as ComponentProps<typeof WorkflowsListColumn>['templatesList']

const listColumn = (canAuthor: boolean) => createElement(WorkflowsListColumn, {
  canAuthor,
  designerAvailable: true,
  failedRunsCount: 0,
  filteredTemplates: [],
  onImported: () => {},
  onNewWorkflow: () => {},
  onSelectTemplate: () => {},
  onShowFailedRuns: () => {},
  searchQuery: '',
  selectedTemplateId: undefined,
  setSearchQuery: () => {},
  sortedTemplatesCount: 0,
  templatesList: emptyList,
})

test('the empty Workflows list offers the designer to a viewer who may author', () => {
  const markup = render(['admin'], listColumn(true))
  assert.match(markup, /No workflows yet\. Build one in the designer\./)
  assert.match(markup, /<button[^>]*>New workflow<\/button>/)
})

test('a viewer who may not author gets a read-only list with no action that can only fail', () => {
  const markup = render(['member'], listColumn(false))
  assert.doesNotMatch(markup, /New workflow/)
  assert.doesNotMatch(markup, />Import</)
  assert.doesNotMatch(markup, /type="search"/)
  assert.doesNotMatch(markup, /Build one in the designer/)
  assert.match(markup, /Owner or admin access required/)
  // The failed-runs doorway is entitlement-scoped server-side and stays useful.
  assert.match(markup, /data-testid="failed-runs-toggle"/)
})

test('a refused save names the access it needs instead of a generic error', () => {
  const refused = new ApiClientError('Workflow admin access required', 'FORBIDDEN', 403)
  assert.equal(extractWorkflowSaveError(refused, 'Could not save'), 'Owner or admin access required')
  // Other failures keep their own messages.
  const invalid = new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400, { formErrors: ['Add a step'] })
  assert.equal(extractWorkflowSaveError(invalid, 'Could not save'), 'Add a step')
  // A different refusal is not about authoring access and must not claim it is.
  const revoked = new ApiClientError('Access revoked', 'UOA_ACCESS_REVOKED', 403)
  assert.notEqual(extractWorkflowSaveError(revoked, 'Could not save'), 'Owner or admin access required')
})
