import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  DETAILS_PARAM_SECTIONS,
  canLeaveChannel,
  detailsPath,
  detailsSectionFromLocation,
  detailsSections,
} from '../src/components/features/channels/details/details-sections'

/**
 * A conversation's Details (admin overhaul plan §6.6): which sections it has,
 * and the one address each of them lives at. The three `/info` routes stay
 * routes; everything else is `?section=` on the first of them.
 */

const source = (path: string): string =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('a room has all seven sections; a direct message has what applies to it', () => {
  assert.deepEqual(detailsSections({ type: 'standard' }), [
    'general', 'people', 'agents', 'notifications', 'responses', 'automations', 'webhooks',
  ])
  // Agents are placed only in rooms, a decision policy is accepted only on a
  // standard channel, and automations are installed on rooms: a direct
  // message — one-to-one, a group, or an agent's own home — has none of them.
  assert.deepEqual(detailsSections({ type: 'dm' }), ['general', 'people', 'notifications'])
  assert.deepEqual(
    detailsSections({ systemChannelType: 'global_agent', type: 'dm' } as Parameters<typeof detailsSections>[0]),
    ['general', 'people', 'notifications'],
  )
})

test('a room offers Leave channel to somebody in it, whether or not they may manage it', () => {
  assert.equal(canLeaveChannel({ type: 'standard', viewerIsMember: true }), true)
  // An organisation admin reading a room they never joined has nothing to leave.
  assert.equal(canLeaveChannel({ type: 'standard', viewerIsMember: false }), false)
  // The server refuses to change the members of these: a direct message, a
  // system conversation and a dashboard's conversation.
  assert.equal(canLeaveChannel({ type: 'dm', viewerIsMember: true }), false)
  assert.equal(canLeaveChannel(
    { systemChannelType: 'global_agent', type: 'standard', viewerIsMember: true } as Parameters<typeof canLeaveChannel>[0],
  ), false)
  assert.equal(canLeaveChannel(
    { dashboardId: '00000000-0000-4000-8000-000000000001', type: 'standard', viewerIsMember: true },
  ), false)
})

test('General keys a room’s settings once, so the form is never drawn twice', () => {
  // The form and Leave channel once shared a key as siblings, and React drew the form twice.
  const general = source('components/features/channels/details/DetailsGeneral.tsx')
  assert.equal(general.match(/key=\{channel\.id\}/g)?.length, 1)
})

test('every Details section has a readable label in all supported locales', () => {
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const catalog = JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${locale}/channels.json`, import.meta.url), 'utf8',
    )) as { overhaul: { section: Record<string, string> } }
    assert.deepEqual(Object.keys(catalog.overhaul.section).sort(), [
      'agents', 'automations', 'general', 'notifications', 'people', 'responses', 'webhooks',
    ])
    for (const label of Object.values(catalog.overhaul.section)) {
      assert.ok(label.trim().length > 0, `${locale} has a blank section label`)
      assert.doesNotMatch(label, /Jev|decision policy|MCP|Ledger/i)
    }
  }
})

test('each section has exactly one address', () => {
  assert.equal(detailsPath('c1', 'general'), '/channels/c1/info')
  assert.equal(detailsPath('c1', 'people'), '/channels/c1/info/members')
  assert.equal(detailsPath('c1', 'responses'), '/channels/c1/info?section=responses')
  // People is a route, never also a `?section=` value.
  assert.ok(!(DETAILS_PARAM_SECTIONS as readonly string[]).includes('people'))
  // The conversation's own `?tab=` rides along, and a stale `section` does not.
  assert.equal(detailsPath('c1', 'people', '?tab=files&section=agents'), '/channels/c1/info/members?tab=files')
  assert.equal(detailsPath('c1', 'agents', '?tab=files'), '/channels/c1/info?tab=files&section=agents')
})

test('an address reads back as its section, and anything else as General', () => {
  assert.equal(detailsSectionFromLocation('/channels/c1/info', ''), 'general')
  assert.equal(detailsSectionFromLocation('/channels/c1/info', '?section=automations'), 'automations')
  assert.equal(detailsSectionFromLocation('/channels/c1/info', '?section=webhooks'), 'webhooks')
  assert.equal(detailsSectionFromLocation('/channels/c1/info/members', ''), 'people')
  assert.equal(detailsSectionFromLocation('/channels/c1/info/members/add', ''), 'people')
  // The route wins over a param that names another section.
  assert.equal(detailsSectionFromLocation('/channels/c1/info/members', '?section=agents'), 'people')
  // A section the address cannot name degrades to General, never to nothing.
  assert.equal(detailsSectionFromLocation('/channels/c1/info', '?section=people'), 'general')
  assert.equal(detailsSectionFromLocation('/channels/c1/info', '?section=decisions'), 'general')
})

test('closing Details is the route’s own Back, which asks no owner', () => {
  // The split layout's sheet registers as a Back owner; its close must not
  // ask the one resolver, which would answer with the sheet itself.
  const provider = source('layouts/admin-shell/PhoneNavigationProvider.tsx')
  assert.match(
    provider,
    /performRouteBack: \(\) => \{\s*const action = resolveBack\(\{\s*ledger: currentLedger\(\),\s*owners: null,/,
  )
  const host = source('components/features/channels/workspace/useConversationDetails.tsx')
  assert.match(host, /onClose=\{onClose\}/)
  assert.match(source('components/features/channels/workspace/ChannelWorkspace.tsx'), /onClose: onRouteBack/)
  assert.match(source('pages/ChannelsPage.tsx'), /onRouteBack=\{\(\) => navigation\?\.performRouteBack\(\)\}/)
  // One panel, a sheet on `split` and the pushed screen itself on `single`.
  const details = source('components/features/channels/details/ConversationDetails.tsx')
  assert.match(
    details,
    /if \(layout === 'split'\) \{\s*return \(\s*<Sheet onClose=\{onClose\} open=\{open\} side="right"/,
  )
  assert.match(details, /return open \? panel : null/)
})

test('the retired conversation surfaces are gone, and nothing renders them', () => {
  for (const path of [
    'components/features/channels/ConversationInfoFlow.tsx',
    'components/shared/ChannelSettingsDialog.tsx',
    'components/shared/ChannelMembersPopup.tsx',
    'components/shared/MemberManagementPopup.tsx',
  ]) {
    assert.throws(() => source(path), /ENOENT/, `${path} still exists`)
  }
  const page = source('components/features/channels/workspace/ChannelWorkspace.tsx')
  assert.doesNotMatch(page, /showMembersPopup|setShowChannelSettings/)
  assert.match(page, /onOpenDetails=\{details\.openDetails\}/)
  assert.match(page, /onOpenMembers=\{details\.openMembers\}/)
})

test('thread Details sections keep their exact origin and existing URL state', () => {
  assert.equal(detailsPath('c1', 'general', '?tab=files', 't1'), '/channels/c1/threads/t1/info?tab=files')
  assert.equal(detailsPath('c1', 'people', '?tab=files&section=agents', 't1'),
    '/channels/c1/threads/t1/info/members?tab=files')
  assert.equal(detailsPath('c1', 'notifications', '', 't1'),
    '/channels/c1/threads/t1/info?section=notifications')
  assert.equal(detailsSectionFromLocation('/channels/c1/threads/t1/info/members', '?section=agents'), 'people')
})
