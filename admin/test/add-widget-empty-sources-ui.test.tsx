import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createInstance } from 'i18next'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { AddWidgetPanel } from '../src/components/features/dashboards/AddWidgetPanel.js'
import type { DashboardSourceRecord } from '../src/facades/dashboards/hooks.js'
import { dashboardKeys } from '../src/facades/dashboards/keys.js'
import { LocalBackProvider } from '../src/navigation/LocalBackContext.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: {
    en: {
      common: { close: 'Close', closeNamed: 'Close {{name}}' },
      dashboards: {
        addWidget: 'Add a widget',
        breakdown: 'Breakdown',
        composition: 'Composition',
        correlation: 'Correlation',
        noSourcesBody: 'Widgets read from a team data source. Ask Dashboard Designer to create one, or connect an app first.',
        noSourcesTitle: 'No data sources connected yet',
        numberCard: 'Number card',
        openAppsAndConnections: 'Open Apps & connections',
        openDesigner: 'Open Dashboard Designer',
        question_breakdown: 'How does it split across categories?',
        question_composition: 'What share does each category make up?',
        question_correlation: 'How do two measures relate?',
        question_number: 'What is the number now?',
        question_status: 'Is it ok, warning, or failing?',
        question_table: 'What are the actual records?',
        question_target: 'How close is the current value to its target?',
        question_trend: 'How has it moved over time?',
        status: 'Status',
        table: 'Table',
        target: 'Target',
        trend: 'Trend',
      },
    },
  },
})

const renderPanel = (sources: DashboardSourceRecord[]): string => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: Infinity } },
  })
  queryClient.setQueryData(dashboardKeys.sources, sources)
  const api = { get: async () => sources } as unknown as ApiClient

  return renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          ApiClientProvider,
          { client: api },
          createElement(
            MemoryRouter,
            { initialEntries: ['/projects/proj-1/dashboards/dash-1'] },
            createElement(
              LocalBackProvider,
              null,
              createElement(AddWidgetPanel, {
                dashboardId: 'dash-1',
                onAdded: () => undefined,
                onClose: () => undefined,
                onOpenDesigner: () => undefined,
              }),
            ),
          ),
        ),
      ),
    ),
  )
}

test('AddWidgetPanel shows an empty-state notice and doorways when the team has no data sources', () => {
  const html = renderPanel([])

  assert.match(html, /data-testid="add-widget-no-sources"/)
  assert.match(html, /No data sources connected yet/)
  assert.match(html, /Open Dashboard Designer/)
  assert.match(html, /Open Apps &amp; connections/)
})

test('AddWidgetPanel hides the empty-sources notice when at least one data source exists', () => {
  const html = renderPanel([
    {
      credentialMode: null,
      id: 'src-1',
      intervalMinutes: null,
      kind: 'static',
      lastErrorCode: null,
      lastValidatedAt: null,
      name: 'Revenue table',
      origin: null,
      outputColumns: [{ key: 'total', label: 'Total', nullable: false, type: 'number' }],
      path: null,
      refreshMode: 'manual',
      transform: null,
    },
  ])

  assert.doesNotMatch(html, /data-testid="add-widget-no-sources"/)
})
