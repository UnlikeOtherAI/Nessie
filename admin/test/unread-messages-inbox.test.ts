import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('Unread messages is a permanent bold destination directly below Threads', () => {
  // That it is listed with nothing unread, and where, is asserted on the
  // menu's model in channels-menu-model.test.ts.
  const menu = readSource('../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx')
  const inboxGroup = readSource('../src/layouts/admin-shell/channels-menu/buildChannelsMenuInboxGroup.tsx')
  const row = readSource('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx')
  const styles = readSource('../src/styles.css')

  assert.doesNotMatch(inboxGroup, /unreadMessageCount > 0/)
  assert.match(inboxGroup, /label: t\.shell\('sidebar\.unreadMessages'\)/)
  assert.equal(catalogText('shell', 'sidebar.unreadMessages'), 'Unread messages')
  assert.ok(inboxGroup.indexOf("id: 'threads'") < inboxGroup.indexOf("id: 'unread-messages'"))
  assert.ok(menu.indexOf('inbox:') < menu.indexOf('starred:'))
  // A row with something unread is drawn heavier.
  assert.match(row, /'data-unread': unread \? 'true' : undefined|data-unread=\{unread \? 'true' : undefined\}/)
  assert.match(styles, /\.sidebar-menu-row\[data-unread='true'\]/)
})

test('unread message rows open the destination supplied for their latest unread message', () => {
  const page = readSource('../src/pages/UnreadMessagesPage.tsx')
  const router = readSource('../src/router.tsx')

  const row = readSource('../src/components/shared/interface/UnreadMessageRow.tsx')
  assert.match(row, /onClick=\{openConversation\}/)
  assert.match(page, /openConversation=\{\(\) => void navigate\(item\.href, \{ state: \{ interfaceChatOriginKey: key \} \}\)\}/)
  // Route-level code splitting (05-pages-routing.md F1): UnreadMessagesPage
  // is lazy-loaded, not statically imported, so the route wires the lazy
  // component through the shared `lazyElement` Suspense wrapper.
  assert.match(router, /path: '\/unread-messages', element: lazyElement\(UnreadMessagesPage, 'list'\)/)
})

test('the empty unread inbox is the shared caught-up card', () => {
  const page = readSource('../src/pages/UnreadMessagesPage.tsx')

  // Content design system migration (2026-09-01): the bespoke dashed card is
  // now the shared `EmptyState` primitive (which itself renders the dashed
  // border every other empty list in the admin uses), inside `PageBody`
  // rather than a page-local centering wrapper.
  assert.match(page, /<EmptyState title=\{t\('unread\.allCaughtUp'\)\}>/)
  assert.equal(catalogText('inbox', 'unread.allCaughtUp'), 'You are all caught up')
  assert.match(page, /import \{ EmptyState \} from '..\/components\/shared\/EmptyState'/)
  assert.doesNotMatch(page, /No unread messages/)
})
