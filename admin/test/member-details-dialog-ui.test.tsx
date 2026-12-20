import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { MemberRosterPermissions, TeamMemberRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createInstance } from 'i18next'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import { MemberDetailsDialog } from '../src/components/features/settings/MemberDetailsDialog.js'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../src/providers/auth-session-context.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: {
    en: {
      common: { close: 'Close', closeNamed: 'Close {{name}}' },
      settings: {
        members: {
          member: 'Member',
          details: {
            close: 'Close',
            deactivateInOrganization: 'Deactivate in organisation',
            organizationDescription: 'Organisation description',
            ownsOrganization: 'They own this organisation. Ownership can only be handed over in UnlikeOtherAI.',
            removeFromTeam: 'Remove from team',
            role: 'Role',
            teamDescription: 'Change their role in this team.',
          },
          roles: { admin: 'Admin', member: 'Member', owner: 'Owner' },
        },
      },
    },
  },
})

const permissions: MemberRosterPermissions = {
  addMember: false,
  changeMemberRole: true,
  deactivateMember: true,
  removeMember: true,
  teamRoleOptions: ['admin', 'member'],
  viewMemberEmail: true,
}

const renderDialog = (member: TeamMemberRecord): string => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: Infinity } },
  })
  const api = { get: async () => ({}) } as unknown as ApiClient
  const session = {
    me: {
      context: { organizationId: 'org-1', projectId: 'proj-1', teamId: 'team-1' },
      user: { displayName: 'Team Admin', email: 'admin@acme.test', id: 'user-admin', roleIds: ['admin'] },
    },
    sessionState: 'authenticated',
    startupSettled: true,
  } as unknown as AuthSessionContextValue

  return renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          AuthSessionContext.Provider,
          { value: session },
          createElement(
            ApiClientProvider,
            { client: api },
            createElement(MemberDetailsDialog, {
              member,
              onClose: () => undefined,
              open: true,
              permissions,
              scope: 'team',
              teamId: 'team-1',
            }),
          ),
        ),
      ),
    ),
  )
}

test('MemberDetailsDialog in team scope hides role dropdown, remove, and deactivate buttons for an owner', () => {
  const html = renderDialog({
    displayName: 'Org Owner',
    email: 'owner@acme.test',
    orgRole: 'owner',
    status: 'ACTIVE',
    teamRole: 'owner',
    uoaSub: 'uoa-owner',
    userId: 'user-owner',
  })

  assert.doesNotMatch(html, /<select[^>]*id="member-role"/)
  assert.doesNotMatch(html, /Remove from team/)
  assert.doesNotMatch(html, /Deactivate in organisation/)
  assert.match(html, /They own this organisation/)
})

test('MemberDetailsDialog in team scope keeps role dropdown and remove button for a regular member', () => {
  const html = renderDialog({
    displayName: 'Regular Member',
    email: 'member@acme.test',
    orgRole: 'member',
    status: 'ACTIVE',
    teamRole: 'member',
    uoaSub: 'uoa-member',
    userId: 'user-member',
  })

  assert.match(html, /<select[^>]*id="member-role"/)
  assert.match(html, /Remove from team/)
  assert.match(html, /Deactivate in organisation/)
})
