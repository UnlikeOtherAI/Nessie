import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, DocumentPublicLinkListItemSchema, DocumentPublicLinkReadSchema,
} from '@nessie/schemas'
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
    contacts={['Sam Patel']} sharer="Alex Rivera" pending={false} error={false} onChange={noop} />)

test('Share shows the server state and actions for the document', () => {
  assert.match(share(), /aria-checked="false"/)
  assert.doesNotMatch(share(), /Stop sharing|Public link/)
  const active = share({ active: true })
  assert.match(active, /aria-checked="true"/)
  assert.match(active, /Shared by Alex Rivera on/)
  assert.match(active, /Stop sharing/)
  assert.match(active, /Copy<\/button>/)
  assert.match(active, /example\.test\/shared\/example/)
  const readOnly = share({ active: true, canManage: false })
  assert.match(readOnly, /Anyone with the link can view/)
  assert.doesNotMatch(readOnly, /role="switch"|Stop sharing|Copy<\/button>/)
  assert.match(share({ canManage: false }), /Sharing by link is off/)
})

test('a block explains the reason and leaves an existing link revocable', () => {
  for (const [blockedBy, message] of [
    ['policy', /administrator has turned off sharing by link.*Sam Patel/],
    ['kind', /This kind of document can.t be shared by link yet/],
    ['sensitivity', /This document is marked sensitive/],
  ] as const) {
    const html = share({ active: true, blockedBy })
    assert.match(html, message)
    assert.match(html, /Stop sharing/)
    assert.doesNotMatch(html, /role="switch"|example\.test\/shared\/example/)
  }
})

test('policy controls reflect the effective value and a lock above the team', () => {
  const setting = {
    key: DOCUMENT_PUBLIC_LINKS_SETTING_KEY, value: 'off', setAtScope: 'organization' as const,
    lockedAtScope: 'organization' as const, canEdit: true, lockedHere: true,
  }
  const organisation = renderToStaticMarkup(<DocumentLinkPolicyControls
    setting={setting} scope="organization" pending={false} change={noop} />)
  assert.match(organisation, /aria-checked="false".*Allow sharing documents by link/)
  assert.match(organisation, /aria-checked="true".*Use this choice for all teams/)
  const team = renderToStaticMarkup(<DocumentLinkPolicyControls
    setting={{ ...setting, canEdit: false, lockedHere: false }} scope="team" pending={false} change={noop} />)
  assert.match(team, /aria-disabled="true"/)
  assert.match(team, /aria-checked="false"/)
})

test('the list distinguishes a suspended link and gives it a revoke action', () => {
  const { pageId, createdAt, createdByUserId } = link
  const row = DocumentPublicLinkListItemSchema.parse({ pageId, createdAt, createdByUserId, title: 'Workshop schedule',
    spaceId: 'a2000000-0000-4000-8000-000000000003', opens: false })
  const names = new Map([[row.createdByUserId, 'Alex Rivera']])
  const render = (opens: boolean) => renderToStaticMarkup(
    <DocumentPublicLinksTable names={names} rows={[{ ...row, opens }]} pending={false} open={noop} stop={noop} />,
  )
  const closed = render(false)
  assert.match(closed, /Open Workshop schedule/)
  assert.match(closed, /This link isn’t opening right now/)
  assert.match(closed, /Alex Rivera/)
  assert.match(closed, /Stop sharing/)
  assert.doesNotMatch(render(true), /isn’t opening/)
})
