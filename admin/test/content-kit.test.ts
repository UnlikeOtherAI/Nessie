import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { TableWidgetView } from '../src/components/features/dashboards/WidgetPanels.js'
import { Card } from '../src/components/shared/Card.js'
import { ChoiceGroup } from '../src/components/shared/ChoiceGroup.js'
import { DataTable } from '../src/components/shared/DataTable.js'
import { EmptyState } from '../src/components/shared/EmptyState.js'
import { FormError, FormSuccess } from '../src/components/shared/FormActions.js'
import { FormField } from '../src/components/shared/FormField.js'
import { Input } from '../src/components/shared/FormControls.js'
import { KeyValueList } from '../src/components/shared/KeyValueList.js'
import { Row, RowList } from '../src/components/shared/RowList.js'
import { StatTile } from '../src/components/shared/StatTile.js'
import { Notice } from '../src/components/primitives/Notice.js'
import { Pill } from '../src/components/primitives/Pill.js'
import { SectionLabel } from '../src/components/primitives/SectionLabel.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
// The kit's own words ("Required", a row's "Open") are read below, so this
// file loads them itself rather than relying on whichever file ran before it.
await initializeLocalization()
await i18n.changeLanguage('en-GB')

const render = (node: React.ReactElement): string => renderToStaticMarkup(node)

test('a Card refuses to contain another Card', () => {
  // The no-nesting rule, enforced where it is written rather than noticed in
  // review. Production keeps rendering; only development throws.
  assert.throws(
    () => render(createElement(Card, {}, createElement(Card, {}, 'inner'))),
    /Card cannot be nested inside another Card/,
  )

  assert.doesNotThrow(() => render(createElement(Card, {}, 'alone')))
})

test('a Card carries its tone as a class, because utilities are inert on it', () => {
  // `.admin-card` is unlayered, so `border-[color:var(--accent)]` on the same
  // element does nothing — three executor panels shipped exactly that and
  // never drew the border they intended.
  const markup = render(createElement(Card, { tone: 'attention' }, 'x'))

  assert.match(markup, /admin-card-attention/)
  assert.doesNotMatch(markup, /border-\[color:var\(--accent\)\]/)
})

test('Card variants are the two densities, not free-form padding', () => {
  assert.match(render(createElement(Card, {}, 'x')), /admin-card p-4/)
  assert.match(render(createElement(Card, { variant: 'row' }, 'x')), /admin-card p-3/)
})

test('a RowList draws its own frame alone and drops it inside a Card', () => {
  const standalone = render(
    createElement(RowList, {}, createElement(Row, { key: 'a', title: 'Alpha' })),
  )
  assert.match(standalone, /record-list-frame/)
  assert.match(standalone, /divide-y/)

  const nested = render(
    createElement(
      Card,
      {},
      createElement(RowList, {}, createElement(Row, { key: 'a', title: 'Alpha' })),
    ),
  )
  assert.doesNotMatch(nested, /record-list-frame/, 'a bordered box inside a bordered box')
  assert.match(nested, /divide-y/, 'depth is still expressed, as dividers')
})

test('a Row is only a control when it can actually do something', () => {
  const inert = render(createElement(Row, { title: 'Alpha' }))
  assert.doesNotMatch(inert, /<button/)

  const clickable = render(createElement(Row, { onClick: () => undefined, title: 'Alpha' }))
  assert.match(clickable, /<button/)
})

test('a selected Row is marked for assistive tech, not only in colour', () => {
  const markup = render(
    createElement(Row, { onClick: () => undefined, selected: true, title: 'Alpha' }),
  )

  assert.match(markup, /aria-current="true"/)
  assert.match(markup, /border-\[color:var\(--accent\)\]/)
})

test('a KeyValueList is a real definition list', () => {
  const markup = render(
    createElement(KeyValueList, { items: [{ label: 'Team', value: 'Ops' }] }),
  )

  assert.match(markup, /<dl/)
  assert.match(markup, /<dt/)
  assert.match(markup, /<dd/)
})

test('a KeyValueList drops its frame inside a Card too', () => {
  const standalone = render(
    createElement(KeyValueList, { items: [{ label: 'Team', value: 'Ops' }] }),
  )
  assert.match(standalone, /record-list-frame/)

  const nested = render(
    createElement(
      Card,
      {},
      createElement(KeyValueList, { items: [{ label: 'Team', value: 'Ops' }] }),
    ),
  )

  assert.doesNotMatch(nested, /record-list-frame/)
})

test('a DataTable renders real column headers and a caption', () => {
  const markup = render(
    createElement(DataTable<{ id: string; name: string }>, {
      columns: [
        { header: 'Name', key: 'name', render: (row) => row.name },
        { align: 'right', header: 'Id', key: 'id', render: (row) => row.id },
      ],
      expandable: false,
      label: 'Agents',
      rowKey: (row) => row.id,
      rows: [{ id: '1', name: 'Alpha' }],
    }),
  )

  assert.match(markup, /<caption class="sr-only">Agents<\/caption>/)
  assert.match(markup, /scope="col"/)
  assert.match(markup, /admin-table/)
  assert.match(markup, /admin-table-frame/)
  assert.match(markup, /border-b border-\[color:var\(--sep\)\]/)
  assert.match(markup, /Alpha/)
  assert.doesNotMatch(markup, /aria-label="Expand Agents"/)
  // Numbers line up under each other or they cannot be compared.
  assert.match(markup, /text-right tabular-nums/)
})

test('a sorted DataTable column announces its direction', () => {
  const markup = render(
    createElement(DataTable<{ id: string }>, {
      columns: [{ header: 'Id', key: 'id', render: (row) => row.id, sortable: true }],
      expandable: false,
      label: 'Rows',
      onSortChange: () => undefined,
      rowKey: (row) => row.id,
      rows: [{ id: '1' }],
      sort: { field: 'id', order: 'desc' },
    }),
  )

  assert.match(markup, /aria-sort="descending"/)
})

test('a detail row has the standard trailing chevron action', () => {
  const markup = render(
    createElement(DataTable<{ id: string }>, {
      columns: [{ header: 'Id', key: 'id', render: (row) => row.id }],
      expandable: false,
      label: 'Rows',
      onRowClick: () => undefined,
      rowActionLabel: (row) => `Open ${row.id}`,
      rowKey: (row) => row.id,
      rows: [{ id: 'one' }],
    }),
  )

  assert.match(markup, /aria-label="Open one"/)
  assert.match(markup, /m9 18 6-6-6-6/)
  assert.match(markup, /tabindex="0"/)
})

test('a fixed table gives its trailing Open column a width of its own', () => {
  const table = (layout: 'auto' | 'fixed') => render(
    createElement(DataTable<{ id: string }>, {
      columns: [{ header: 'Id', key: 'id', render: (row) => row.id }],
      expandable: false,
      label: 'Rows',
      layout,
      onRowClick: () => undefined,
      rowActionLabel: (row) => `Open ${row.id}`,
      rowKey: (row) => row.id,
      rows: [{ id: 'one' }],
    }),
  )
  const openHeader = /<th[^>]*style="width:([^"]+)"[^>]*><span class="sr-only">Open<\/span><\/th>/
  // A fixed table shares what is left between the columns without a width, so
  // an unsized Open column would take an equal share — half the row on a phone.
  assert.equal(openHeader.exec(table('fixed'))?.[1], 'calc(2rem + var(--table-row-open-target, 2rem))')
  // An auto table sizes it to the chevron already.
  assert.doesNotMatch(table('auto'), openHeader)
})

test('a loading DataTable draws its shape, an empty one says so', () => {
  const columns = [{ header: 'Id', key: 'id', render: (row: { id: string }) => row.id }]

  const loading = render(
    createElement(DataTable<{ id: string }>, {
      columns,
      expandable: false,
      label: 'Rows',
      loading: true,
      rowKey: (row) => row.id,
      rows: [],
      skeletonRows: 3,
    }),
  )
  assert.equal(loading.match(/animate-pulse/g)?.length, 3)

  const empty = render(
    createElement(DataTable<{ id: string }>, {
      columns,
      empty: createElement(EmptyState, {}, 'No rows yet.'),
      expandable: false,
      label: 'Rows',
      rowKey: (row) => row.id,
      rows: [],
    }),
  )
  assert.match(empty, /No rows yet\./)
  assert.doesNotMatch(empty, /<table/, 'an empty table is a sentence, not an empty grid')
})

test('a FormField wires the control to its label, error and help', () => {
  const markup = render(
    createElement(
      FormField,
      { error: 'Name is already taken.', help: 'Shown to your team.', label: 'Name' },
      createElement(Input, { value: '', onChange: () => undefined }),
    ),
  )

  const controlId = /<input[^>]*\sid="([^"]+)"/.exec(markup)?.[1]
  assert.ok(controlId, 'the control must carry the generated id')

  assert.match(markup, new RegExp(`for="${controlId}"`), 'the label points at the control')
  assert.match(markup, /aria-invalid="true"/)
  assert.match(markup, new RegExp(`aria-describedby="[^"]*${controlId}-help`))
  assert.match(markup, new RegExp(`aria-describedby="[^"]*${controlId}-error`))
  assert.match(markup, /role="alert"/, 'a submit-time error interrupts the reader')
  assert.match(markup, /Name is already taken\./)
})

test('a FormField without an error leaves the control valid and undescribed', () => {
  const markup = render(
    createElement(
      FormField,
      { label: 'Name' },
      createElement(Input, { value: '', onChange: () => undefined }),
    ),
  )

  assert.doesNotMatch(markup, /aria-invalid/)
  assert.doesNotMatch(markup, /role="alert"/)
})

test('a required field says so visibly and on the control itself, not only by refusing to submit', () => {
  const markup = render(
    createElement(
      FormField,
      { label: 'Name', required: true },
      createElement(Input, { value: '', onChange: () => undefined }),
    ),
  )

  assert.match(markup, /title="Required"/)
  assert.match(markup, /<input[^>]*\brequired(?:=""|\b)/)
})

test('form-level messages carry the right urgency and render nothing when empty', () => {
  assert.match(render(createElement(FormError, {}, 'Could not save.')), /role="alert"/)
  assert.match(render(createElement(FormSuccess, {}, 'Saved.')), /role="status"/)
  assert.equal(render(createElement(FormError, {})), '')
  assert.equal(render(createElement(FormSuccess, {})), '')
})

test('an inline ChoiceGroup delegates to the animated TabBar radio group', () => {
  const markup = render(
    createElement(ChoiceGroup<'a' | 'b'>, {
      label: 'Depth',
      onChange: () => undefined,
      options: [
        { label: 'Quick', value: 'a' },
        { label: 'Deep', value: 'b' },
      ],
      value: 'b',
    }),
  )

  assert.match(markup, /<fieldset/)
  assert.match(markup, /<legend/)
  assert.match(markup, /role="radiogroup"/)
  assert.equal(markup.match(/role="radio"/g)?.length, 2)
  assert.equal(markup.match(/aria-checked="true"/g)?.length, 1)
  assert.equal(markup.match(/tabindex="0"/g)?.length, 1)
})

test('a ChoiceGroup field error is linked to its fieldset and uses the inline error renderer', () => {
  const markup = render(
    createElement(ChoiceGroup<'a' | 'b'>, {
      error: 'Choose a business type.',
      label: 'Business type',
      onChange: () => undefined,
      options: [{ label: 'Company', value: 'a' }, { label: 'Partnership', value: 'b' }],
      value: 'a',
    }),
  )

  assert.match(markup, /<fieldset[^>]*aria-describedby="choice-group-[^"]+-error"[^>]*aria-invalid="true"/)
  assert.match(markup, /class="mt-1 text-xs text-\[color:var\(--danger-text\)\]"[^>]*role="alert"/)
  assert.match(markup, /Choose a business type\./)
})

test('a card ChoiceGroup stays a native radio field', () => {
  const markup = render(
    createElement(ChoiceGroup<'a' | 'b'>, {
      label: 'Visibility',
      onChange: () => undefined,
      options: [
        { description: 'Only members can see it.', label: 'Private', value: 'a' },
        { description: 'Everyone can see it.', label: 'Shared', value: 'b' },
      ],
      value: 'b',
      variant: 'card',
    }),
  )

  assert.equal(markup.match(/type="radio"/g)?.length, 2)
  const names = [...markup.matchAll(/name="([^"]+)"/g)].map((match) => match[1])
  assert.equal(new Set(names).size, 1)
  assert.equal(markup.match(/checked=""/g)?.length, 1)
})

test('an EmptyState can carry a title and a way out', () => {
  const markup = render(
    createElement(
      EmptyState,
      { action: createElement('button', { type: 'button' }, 'Connect'), title: 'No connections' },
      'Connect an account to get started.',
    ),
  )

  assert.match(markup, /admin-empty-state/)
  assert.match(markup, /No connections/)
  assert.match(markup, /Connect an account/)
  assert.match(markup, /<button type="button">Connect<\/button>/)
})

test('a StatTile colours the number, never the box', () => {
  const markup = render(
    createElement(StatTile, { detail: 'this month', label: 'Spend', tone: 'danger', value: '£12' }),
  )

  assert.match(markup, /text-\[color:var\(--danger-text\)\]/)
  assert.match(markup, /admin-card/)
  assert.doesNotMatch(markup, /bg-\[color:var\(--danger/)
})

test('the primitive gaps the audit named are closed', () => {
  // Each of these tones or sizes was the stated reason a surface hand-rolled
  // its own copy instead of using the primitive.
  assert.match(render(createElement(Notice, { tone: 'info' }, 'x')), /--info-soft/)
  assert.match(render(createElement(Notice, { tone: 'neutral' }, 'x')), /--overlay-weak/)
  assert.match(render(createElement(Pill, { tone: 'outline' }, 'x')), /border border-\[color:var\(--sep\)\]/)
  assert.doesNotMatch(render(createElement(Pill, { tone: 'outline' }, 'x')), /bg-/)
  assert.match(render(createElement(Pill, { height: 'control' }, 'x')), /h-6/)
  assert.match(render(createElement(SectionLabel, { size: 'sm' }, 'x')), /tracking-\[0\.16em\]/)
})

test('embedded tables retain compact sticky cells and formatted value titles without a record frame', () => {
  const markup = render(createElement(DataTable<{ id: string; value: string }>, {
    columns: [{ header: 'Value', key: 'value', render: (row) => row.value, title: (row) => row.value }],
    expandable: true,
    label: 'Delivery evidence',
    presentation: 'embedded',
    rowKey: (row) => row.id,
    rows: [{ id: '1', value: 'Long delivery evidence' }],
    viewportClassName: 'min-h-0 flex-1',
  }))
  assert.match(markup, /sticky top-0 truncate/)
  assert.match(markup, /max-w-\[240px\] truncate px-2 py-1\.5 tabular-nums/)
  assert.match(markup, /title="Long delivery evidence"/)
  assert.match(markup, /min-h-0 flex-1/)
  assert.doesNotMatch(markup, /admin-table-frame/)
  assert.doesNotMatch(markup, /class="admin-table /)
  assert.match(markup, /aria-label="Delivery evidence"/)
  assert.doesNotMatch(markup, /<caption/)
})


test('embedded dashboard tables sort, limit and preserve repeated records with formatted titles', () => {
  const repeated = { name: 'Repeat', value: 2, completed: '2026-10-02T09:00:00.000Z' }
  const markup = render(createElement(TableWidgetView, {
    widget: { schemaVersion: 1, kind: 'table', sourceId: 'source',
      presentation: { title: 'Delivery', style: 'standard', density: 'cozy', tone: 'neutral', legend: 'hidden' }, binding: { columns: [
        { key: 'name', label: 'Name' }, { key: 'value', label: 'Value' },
        { key: 'completed', label: 'Completed' },
      ], sort: { key: 'value', direction: 'desc' }, maxRows: 3 } },
    dataset: { schemaVersion: 1, fetchedAt: '2026-10-02T09:00:00.000Z', columns: [
      { key: 'name', label: 'Name', type: 'string', nullable: false },
      { key: 'value', label: 'Value', type: 'number', nullable: false },
      { key: 'completed', label: 'Completed', type: 'datetime', nullable: false },
    ], rows: [{ ...repeated, name: 'First', value: 10 }, repeated, repeated, { ...repeated, name: 'Limited', value: 1 }] },
  }))
  assert.ok(markup.indexOf('First') < markup.indexOf('Repeat'))
  assert.equal((markup.match(/title="Repeat"/g) ?? []).length, 2)
  assert.doesNotMatch(markup, /Limited/)
  assert.doesNotMatch(markup, /title="2026-10-02T09:00:00.000Z"/)
  assert.equal((markup.match(/<td/g) ?? []).length, 9)
})
