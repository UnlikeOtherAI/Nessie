import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, DocumentPublicLinkListItemSchema, DocumentPublicLinkReadSchema,
} from '@nessie/schemas'
import { isSharedDocumentLocation } from '../src/lib/shared-document-location'
import { DocumentPublicLinkControls } from '../src/components/features/knowledge/DocumentPublicLinkSection'
import {
  DocumentLinkPolicyControls, DocumentPublicLinksTable,
} from '../src/components/features/knowledge/DocumentPublicLinkSettings'
import { initializeTestLocalization } from './support/localization-assertions.js'

Object.assign(globalThis, { React })
await initializeTestLocalization()

const link = {
  url: 'https://example.test/shared/example',
  pageId: 'a2000000-0000-4000-8000-000000000005',
  createdAt: '2026-11-21T10:00:00.000Z',
  createdByUserId: 'a2000000-0000-4000-8000-000000000001',
}
const noop = () => undefined
const share = (state: { active?: boolean; canManage?: boolean; blockedBy?: 'policy' | 'sensitivity' | 'kind' } = {}) =>
  renderToStaticMarkup(<DocumentPublicLinkControls
    read={DocumentPublicLinkReadSchema.parse({ link: state.active ? link : null,
      canManage: state.canManage ?? true, blockedBy: state.blockedBy ?? null })}
    contacts={['Sam Patel']} kind="spreadsheet" organization="Harbour Studio"
    sharer="Alex Rivera" pending={false} error={false} onChange={noop} />)

test('Share shows the server state and actions for the document', () => {
  assert.match(share(), /aria-checked="false"/)
  assert.doesNotMatch(share(), /Stop sharing|Public link/)
  const active = share({ active: true })
  assert.match(active, /aria-checked="true"/)
  assert.match(active, /Shared by Alex Rivera on/)
  assert.match(active, /Turn this off to stop the link working/)
  assert.doesNotMatch(active, /Stop sharing/)
  assert.match(active, /Copy<\/button>/)
  assert.match(active, /example\.test\/shared\/example/)
  const readOnly = share({ active: true, canManage: false })
  assert.match(readOnly, /Anyone with the link can view/)
  assert.match(readOnly, /Copy<\/button>/)
  assert.match(readOnly, /Ask someone who can edit this document to change this/)
  assert.doesNotMatch(readOnly, /role="switch"|Stop sharing/)
  assert.match(share({ canManage: false }), /Sharing by link is off/)
})

test('Share says what visitors of a web page get, before and after its link is made', () => {
  const page = (active: boolean) => renderToStaticMarkup(<DocumentPublicLinkControls
    read={DocumentPublicLinkReadSchema.parse({
      link: active ? link : null, canManage: true, blockedBy: null, webPage: true,
    })}
    contacts={[]} kind="file" sharer="Alex Rivera" pending={false} error={false} onChange={noop} onCreate={noop} />)
  for (const active of [false, true]) {
    assert.match(page(active), /design preview.*forms on the page don’t send anything/)
  }
  assert.match(page(true), /admin-button-primary[^>]*>Copy<\/button>/)
  assert.doesNotMatch(share({ active: true }), /design preview/)
})

test('a block explains the reason and leaves an existing link revocable', () => {
  for (const [blockedBy, message] of [
    ['policy', /Harbour Studio has turned off sharing by link.*Sam Patel/],
    ['kind', /Spreadsheets can.t be shared by link yet/],
    ['sensitivity', /This document is marked sensitive/],
  ] as const) {
    const html = share({ active: true, blockedBy })
    assert.match(html, message)
    assert.match(html, /You can’t share this document by link/)
    assert.match(html, /role="switch"/)
    assert.doesNotMatch(html, /Stop sharing|example\.test\/shared\/example/)
  }
})

test('policy controls reflect the effective value and a lock above the team', () => {
  const setting = {
    key: DOCUMENT_PUBLIC_LINKS_SETTING_KEY, value: 'off', setAtScope: 'organization' as const,
    lockedAtScope: 'organization' as const, canEdit: true, lockedHere: true,
  }
  const organisation = renderToStaticMarkup(<DocumentLinkPolicyControls
    setting={setting} scope="organization" pending={false} change={noop} />)
  assert.match(organisation, /aria-checked="false".*Allow sharing by link/)
  assert.match(organisation, /aria-checked="true".*Same for every team/)
  const team = renderToStaticMarkup(<DocumentLinkPolicyControls
    setting={{ ...setting, canEdit: false, lockedHere: false }} scope="team" pending={false} change={noop} />)
  assert.match(team, /aria-disabled="true"/)
  assert.match(team, /aria-checked="false"/)
  assert.equal((team.match(/role="switch"/g) ?? []).length, 1)
  assert.match(team, /To choose for this team/)
  const readOnly = renderToStaticMarkup(<DocumentLinkPolicyControls canUnlock={false} contacts={['Sam Patel']}
    organizationName="Harbour Studio" setting={{ ...setting, canEdit: false, lockedHere: false }} scope="team"
    pending={false} change={noop} />)
  assert.match(readOnly, /Set by Harbour Studio for every team.*Ask Sam Patel to change it/)
})

test('the list distinguishes a suspended link and gives it a revoke action', () => {
  const { pageId, createdAt, createdByUserId } = link
  const row = DocumentPublicLinkListItemSchema.parse({ pageId, createdAt, createdByUserId, title: 'Workshop schedule',
    spaceId: 'a2000000-0000-4000-8000-000000000003', opens: false, notOpening: 'sensitivity' })
  const names = new Map([[row.createdByUserId, 'Alex Rivera']])
  const render = (opens: boolean) => renderToStaticMarkup(
    <DocumentPublicLinksTable names={names} rows={[{ ...row, opens, notOpening: opens ? null : row.notOpening }]}
      pending={false} open={noop} stop={noop} />,
  )
  const closed = render(false)
  assert.match(closed, /<a [^>]*>Workshop schedule<\/a>/)
  assert.match(closed, /Not opening: the document is now marked sensitive/)
  assert.match(closed, /Alex Rivera/)
  assert.match(closed, /Stop sharing/)
  assert.match(render(true), />Opens</)
  const empty = renderToStaticMarkup(<DocumentPublicLinksTable names={names} rows={[]} pending={false}
    open={noop} stop={noop} teamName="Workshop" />)
  assert.doesNotMatch(empty, /<th/)
  assert.match(empty, /No documents are shared by link in Workshop/)
})

test('the public entry accepts capability paths and leaves a team called shared alone', () => {
  assert.equal(isSharedDocumentLocation(`/shared/${'A_-'.repeat(14)}0/`), true)
  assert.equal(isSharedDocumentLocation(`/shared/d_${'A'.repeat(43)}`), true)
  for (const normalPath of ['/shared/login', '/shared/documents', '/shared', '/shared/short', '/shared/with/slash']) {
    assert.equal(isSharedDocumentLocation(normalPath), false)
  }
})
