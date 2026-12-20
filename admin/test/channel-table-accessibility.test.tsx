import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TableDetailResponse } from '@nessie/schemas'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { ColumnDialog } from '../src/components/features/tables/grid/ColumnDialog'
import { COLUMN_TYPES } from '../src/components/features/tables/grid/column-types'
import { CreateChannelDialog } from '../src/components/shared/CreateChannelDialog'
import i18n from '../src/i18n/i18n'
import { GroupDmSidebarLabel } from '../src/layouts/admin-shell/GroupDmSidebarLabel'
import { installTestGlobals } from './support/install-test-globals'

const mountInDom = async (node: React.ReactElement) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installTestGlobals({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client: queryClient },
        h(MemoryRouter, null, h(I18nextProvider, { i18n }, node)),
      ),
    )
  })
  return {
    container,
    document: dom.window.document,
    window: dom.window,
    cleanup: async () => {
      await act(async () => root.unmount())
      queryClient.clear()
      restore()
      dom.window.close()
    },
  }
}

const sampleTableDetail: TableDetailResponse = {
  table: {
    id: '00000000-0000-4000-8000-000000000001',
    teamId: '00000000-0000-4000-8000-000000000002',
    name: 'Customers',
    description: '',
    icon: null,
    scope: 'team',
    projectId: null,
    rowCount: 0,
    columnCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    removedAt: null,
  },
  columns: [],
  views: [],
  access: {
    canRead: true,
    canWriteRows: true,
    canEditSchema: true,
    canManage: true,
  },
} as unknown as TableDetailResponse

test('Tables Add a column dialog wires programmatic labels on text inputs and all 11 column-type radios', async () => {
  await i18n.changeLanguage('en-US')
  const { document, cleanup } = await mountInDom(
    h(ColumnDialog, {
      detail: sampleTableDetail,
      mode: { kind: 'add' },
      onClose: () => undefined,
      onShowRows: () => undefined,
    }),
  )
  try {
    const dialog = document.querySelector('[role="dialog"]')
    assert.ok(dialog, 'Add a column dialog renders')

    // Name & description text inputs
    const textInputs = [...dialog.querySelectorAll<HTMLInputElement>('input:not([type="radio"])')]
    assert.equal(textInputs.length, 2)
    const [nameInput, descriptionInput] = textInputs
    assert.ok(nameInput && descriptionInput)

    assert.equal(nameInput.required, true, 'column name input is required')
    assert.equal(nameInput.getAttribute('aria-label'), 'Name')
    assert.equal(nameInput.labels?.length, 1, 'column name input has a programmatic <label>')
    assert.equal(nameInput.labels?.[0]?.getAttribute('for'), nameInput.id)
    assert.match(nameInput.labels?.[0]?.textContent ?? '', /Name/)

    assert.equal(descriptionInput.getAttribute('aria-label'), 'What it holds')
    assert.equal(descriptionInput.labels?.length, 1, 'column description input has a programmatic <label>')
    assert.equal(descriptionInput.labels?.[0]?.getAttribute('for'), descriptionInput.id)

    // Fieldset + legend + all 11 column-type radio buttons
    const fieldset = dialog.querySelector('fieldset')
    assert.ok(fieldset, 'column types are grouped in a <fieldset>')
    assert.equal(fieldset.querySelector('legend')?.textContent?.trim(), 'Type')

    const radios = [...fieldset.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    assert.equal(radios.length, COLUMN_TYPES.length)
    assert.equal(radios.length, 11)

    for (const type of COLUMN_TYPES) {
      const radio = radios.find((input) => input.value === type)
      assert.ok(radio, `radio for ${type} exists`)
      assert.ok(radio.id, `radio for ${type} has an explicit id`)
      assert.equal(radio.labels?.length, 1, `radio for ${type} has a programmatic <label>`)
      assert.equal(radio.labels?.[0]?.getAttribute('for'), radio.id, `label htmlFor matches radio id for ${type}`)
      const expectedLabel = i18n.t(`tablesGrid:types.${type}.label`)
      assert.equal(radio.getAttribute('aria-label'), expectedLabel, `radio aria-label matches ${type}`)
      const describedBy = radio.getAttribute('aria-describedby')
      assert.ok(describedBy, `radio for ${type} has aria-describedby`)
      assert.equal(
        document.getElementById(describedBy)?.textContent?.trim(),
        i18n.t(`tablesGrid:types.${type}.gloss`),
      )
    }

    // Switching to Number exposes Unit and Decimal places inputs with programmatic labels
    const decimalRadio = radios.find((input) => input.value === 'decimal')!
    await act(async () => {
      decimalRadio.click()
    })
    const unitInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Unit"]')
    const scaleInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Decimal places"]')
    assert.ok(unitInput && unitInput.labels?.length === 1)
    assert.equal(unitInput.labels[0]?.getAttribute('for'), unitInput.id)
    assert.ok(scaleInput && scaleInput.labels?.length === 1)
    assert.equal(scaleInput.labels[0]?.getAttribute('for'), scaleInput.id)
  } finally {
    await cleanup()
  }
})

test('Create a channel dialog wires programmatic labels and required on channel name and visibility', async () => {
  await i18n.changeLanguage('en-US')
  const { document, cleanup } = await mountInDom(
    h(CreateChannelDialog, {
      onClose: () => undefined,
      open: true,
    }),
  )
  try {
    const nameInput = document.getElementById('channel-name') as HTMLInputElement | null
    const visibilitySelect = document.getElementById('channel-visibility') as HTMLSelectElement | null
    assert.ok(nameInput, '#channel-name renders')
    assert.ok(visibilitySelect, '#channel-visibility renders')

    assert.equal(nameInput.required, true, '#channel-name has required attribute')
    assert.equal(nameInput.getAttribute('aria-label'), 'Name')
    assert.equal(nameInput.labels?.length, 1, '#channel-name has a programmatic <label>')
    assert.equal(nameInput.labels?.[0]?.getAttribute('for'), 'channel-name')
    assert.equal(nameInput.labels?.[0]?.textContent?.trim(), 'Name')

    assert.equal(visibilitySelect.getAttribute('aria-label'), 'Visibility')
    assert.equal(visibilitySelect.labels?.length, 1, '#channel-visibility has a programmatic <label>')
    assert.equal(visibilitySelect.labels?.[0]?.getAttribute('for'), 'channel-visibility')
    assert.equal(visibilitySelect.labels?.[0]?.textContent?.trim(), 'Visibility')
  } finally {
    await cleanup()
  }
})

test('Channels sidebar label renders each channel name once without duplicating measurement text', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installTestGlobals({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  })
  // Simulate non-zero layout widths so measurement runs for multi-candidate labels too.
  Object.defineProperty(dom.window.HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: HTMLElement) {
      const width = this.classList.contains('group-dm-sidebar-label')
        ? 140
        : (this.textContent?.length ?? 0) * 8
      return { width, height: 18, top: 0, left: 0, right: width, bottom: 18, x: 0, y: 0, toJSON: () => ({}) }
    },
  })
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    for (const channelName of ['general', 'random', 'qa-chan-manual']) {
      await act(async () => {
        root.render(h(GroupDmSidebarLabel, { label: channelName }))
      })
      const span = dom.window.document.querySelector('.group-dm-sidebar-label')
      assert.ok(span)
      assert.equal(span.textContent, channelName, `${channelName} must appear once, not duplicated`)
    }

    // Multi-participant group DM also clears its measurement span after measuring.
    const groupName = 'Pavel Fuchs, Viliam Kopecky, Kuba Rafaj'
    await act(async () => {
      root.render(h(GroupDmSidebarLabel, { label: groupName }))
    })
    const groupSpan = dom.window.document.querySelector('.group-dm-sidebar-label')
    assert.ok(groupSpan)
    assert.equal(groupSpan.children.length, 1)
    assert.equal(groupSpan.children[0]?.textContent, '', 'hidden measurement span is cleared after measuring')
    assert.equal(groupSpan.textContent, 'Pavel F. … +2')
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})
