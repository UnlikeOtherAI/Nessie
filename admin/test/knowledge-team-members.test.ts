import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { MeResponse, MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { teamKeys } from '../src/facades/team/keys.js'
import { useTeamMembers } from '../src/facades/users/team-members.js'
import { useKnowledgePeople } from '../src/components/features/knowledge/useKnowledgePeople.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * `GET /api/v1/identity/team/members` answers one
 * page of the provider's roster as `{ items, permissions }` (the roster
 * route's `relayPage`); read as `{ members }`, both dialogs listed nobody —
 * "No people available.", and "No matches" in the Share picker. This hands the
 * facade the route's own answer and asks it for the people.
 */

const ADA = '00000000-0000-4000-8000-0000000000a1'
const MAYA = '00000000-0000-4000-8000-0000000000a2'

const routeAnswer: MemberRosterPage<TeamMemberRecord> = {
  items: [
    { displayName: 'Ada Owner', uoaSub: 'sub-ada', userId: ADA },
    { displayName: 'Maya Member', uoaSub: 'sub-maya', userId: MAYA },
    // Somebody the provider knows who has not signed in here yet: no local id.
    { displayName: 'Noor Newcomer', uoaSub: 'sub-noor' },
  ],
  permissions: { addMember: false, changeMemberRole: false, removeMember: false, viewMemberEmail: true },
}

const unavailable = async () => { throw new Error('unexpected API call') }
const client = {
  delete: unavailable,
  get: unavailable,
  patch: unavailable,
  post: unavailable,
  put: unavailable,
} as unknown as ApiClient

/** Renders what a dialog would read from the facade: each person and the id a grant would name. */
const Roster = () => {
  const people = useTeamMembers(false).data ?? []
  return createElement(
    'ul',
    null,
    people.map((person) => createElement('li', { key: person.uoaSub }, `${person.displayName}:${person.userId ?? 'none'}`)),
  )
}

test('the one-page team facade reads the people out of the roster route’s answer', () => {
  // `gcTime: Infinity` keeps a cache entry from arming a timer that would hold
  // the shared test process open.
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  queries.setQueryData(teamKeys.members, routeAnswer)
  const markup = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queries },
      createElement(ApiClientProvider, { client }, createElement(Roster)),
    ),
  )
  assert.equal(
    markup,
    `<ul><li>Ada Owner:${ADA}</li><li>Maya Member:${MAYA}</li><li>Noor Newcomer:none</li></ul>`,
  )
})

test('document sharing and space access use the full selected team and only people with a grant id', () => {
  const teamId = '00000000-0000-4000-8000-0000000000a3'
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  const me = { auth: { providerType: 'uoa' }, context: { teamId } } as MeResponse
  queries.setQueryData(teamKeys.members, { ...routeAnswer, items: routeAnswer.items.slice(0, 1) })
  queries.setQueryData(teamKeys.fullRoster('another-team', 'ACTIVE'), [{ displayName: 'Other team', userId: MAYA }])
  queries.setQueryData(teamKeys.fullRoster(teamId, 'ACTIVE'), routeAnswer.items)
  const People = () => {
    const { people } = useKnowledgePeople(me, true)
    return createElement('ul', null, people.map(person =>
      createElement('li', { key: person.id }, `${person.name}:${person.id}`)))
  }
  const markup = renderToStaticMarkup(createElement(QueryClientProvider, { client: queries },
    createElement(ApiClientProvider, { client }, createElement(People))))
  assert.equal(markup, `<ul><li>Ada Owner:${ADA}</li><li>Maya Member:${MAYA}</li></ul>`)
})
