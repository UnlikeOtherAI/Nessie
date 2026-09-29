import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'

import { SidebarMenu } from '../src/components/shared/sidebar-menu/index.js'
import i18n from '../src/i18n/i18n.js'
import {
  buildChannelsMenuModel,
  type ChannelsMenuInput,
} from '../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.js'
import { SidebarEmptyNote } from '../src/layouts/admin-shell/SidebarEmptyNote.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * An empty sidebar section explains itself in a quiet line on the row grid.
 *
 * The dashed "Create your first project." call-to-action it replaces read as an
 * error state and sat on its own geometry, so a section that emptied moved its
 * own left edge. These assert the two things a person actually sees: the
 * sentence, and that it starts where `#general` starts.
 */

// The rows prewarm their route on hover, which reads the api client. Nothing
// here navigates, so an unreachable one is enough to render.
const unavailable = () => Promise.reject(new Error('no request in this test'))
const nothing = () => undefined
// The Channels menu as the shell hands it over, drawn by the one sidebar menu
// with every section open.
const renderChannelsMenu = (shown: Partial<ChannelsMenuInput>): string =>
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(
          ApiClientProvider,
          {
            client: {
              delete: unavailable,
              get: unavailable,
              patch: unavailable,
              post: unavailable,
              put: unavailable,
            } as ApiClient,
          },
          createElement(SidebarMenu, {
            expansion: { isExpanded: (_id: string, fallback: boolean) => fallback, toggle: nothing },
            model: buildChannelsMenuModel({
              attentionCountByProjectId: new Map(),
              collapsedProjectIds: new Set(),
              getPresence: () => null,
              onNavigateAgent: nothing,
              onNavigateChannel: nothing,
              onNavigateDm: nothing,
              onNavigateNewConversation: nothing,
              onNavigateProject: nothing,
              onNavigateThreads: nothing,
              onNavigateUnreadMessages: nothing,
              onOpenCreateChannel: nothing,
              onOpenCreateProject: nothing,
              onOpenPersonalAssistant: nothing,
              onOpenProjectSettings: nothing,
              onToggleStar: nothing,
              pathname: '/threads',
              personalAssistantAgent: null,
              personalAssistantBootstrapping: false,
              personalAssistantUnreadCount: 0,
              picture: 20,
              selectedThreadId: null,
              sidebarAgentDms: [],
              sidebarGroupDms: [],
              sidebarPeople: [],
              sidebarProductAssistants: [],
              standaloneChannels: [],
              starredAgentIds: new Set(),
              starredChannelIds: new Set(),
              starredProjectIds: new Set(),
              starredUserIds: new Set(),
              t: {
                agents: i18n.getFixedT('en-GB', 'agents'),
                common: i18n.getFixedT('en-GB', 'common'),
                conversations: i18n.getFixedT('en-GB', 'agentConversations'),
                shell: i18n.getFixedT('en-GB', 'shell'),
              },
              teamIdByProjectId: new Map(),
              threadsUnreadCount: 0,
              token: null,
              touch: false,
              unreadCountByChannelId: new Map(),
              unreadDirectMessageCount: 0,
              visibleSidebarProjects: [],
              visibleStarredEntries: [],
              ...shown,
            }),
          }),
        ),
      ),
    ),
  )

/** One section of the drawn menu: from its list's id to the next section. */
const section = (html: string, id: string): string => {
  const start = html.indexOf(`id="${id}"`)
  assert.notEqual(start, -1, `the menu draws ${id}`)
  const end = html.indexOf('<section', start)
  return html.slice(start, end === -1 ? undefined : end)
}

test.before(async () => {
  await initializeTestLocalization()
})

test('an empty section says so on the row grid, not in a box of its own', () => {
  const html = renderToStaticMarkup(
    createElement(SidebarEmptyNote, null, 'There are no shared channels yet.'),
  )

  assert.match(html, /There are no shared channels yet\./)
  // Row geometry — the same class every `#channel` row carries.
  assert.match(html, /class="[^"]*admin-sb-item[^"]*"/)
  assert.match(html, /class="[^"]*admin-sb-empty[^"]*"/)
  // Nothing to click and nothing to submit: the "+" in the header is the way in.
  assert.doesNotMatch(html, /<button/)
  assert.doesNotMatch(html, /border-dashed/)
})

test('a note inside a project keeps the indent its channels have', () => {
  const html = renderToStaticMarkup(
    createElement(SidebarEmptyNote, { indent: 'child' }, 'There are no channels yet.'),
  )

  assert.match(html, /class="[^"]*sidebar-child[^"]*"/)
})

test('a note one level deeper keeps the indent the boards it stands in for have', () => {
  const html = renderToStaticMarkup(
    createElement(SidebarEmptyNote, { indent: 'grandchild' }, 'There are no boards yet.'),
  )

  assert.match(html, /class="[^"]*sidebar-grandchild[^"]*"/)
})

test('Shared channels with nothing in it explains itself', () => {
  const html = renderChannelsMenu({})

  assert.match(section(html, 'sidebar-nav-channels'), /There are no shared channels yet\./)
  // The way to add one is still there: the note replaced a call to action, so
  // the header's "+" is now the only one.
  assert.match(html, /aria-label="Create channel"/)
  // Said on the row grid: a note, with nothing to click and nothing to submit.
  assert.match(section(html, 'sidebar-nav-channels'), /<p class="sidebar-menu-note"[^>]*data-menu-item="note"/)
  assert.doesNotMatch(section(html, 'sidebar-nav-channels'), /<button|border-dashed/)
})

test('Shared channels with a channel in it says nothing extra', () => {
  const html = renderChannelsMenu({
    standaloneChannels: [
      { id: 'channel-general', label: 'general', unreadCount: 0 },
    ] as unknown as ChannelsMenuInput['standaloneChannels'],
  })

  assert.match(section(html, 'sidebar-nav-channels'), /general/)
  assert.doesNotMatch(html, /There are no shared channels yet\./)
})

test('a project with no channels says so under its own row', () => {
  const html = renderChannelsMenu({
    visibleSidebarProjects: [
      { channels: [], id: 'delivery', name: 'Delivery' },
    ] as unknown as ChannelsMenuInput['visibleSidebarProjects'],
  })
  const channels = html.slice(html.indexOf('id="sidebar-project-delivery-channels"'))

  assert.match(section(html, 'sidebar-nav-projects'), /Delivery/)
  assert.doesNotMatch(html, /There are no projects in this team yet\./)
  assert.match(
    channels,
    /^[^<]*>\s*<p class="sidebar-menu-note"[^>]*data-menu-depth="1"[^>]*>.*?There are no channels yet\./s,
  )
})

test('the drawn menu is the list the shells find, with its rows findable as before', () => {
  const html = renderChannelsMenu({})

  assert.match(html, /<aside class="admin-sidebar-nav /)
  assert.match(html, /class="sidebar-menu admin-sidebar-scroll" data-phone-root-scroll/)
  // Threads is the current page in this render, and says so once.
  assert.equal(html.match(/aria-current="page"/g)?.length, 1)
  assert.match(html, /<button aria-current="page" class="sidebar-menu-press admin-sb-item"[^>]*>.*?Threads/s)
})
