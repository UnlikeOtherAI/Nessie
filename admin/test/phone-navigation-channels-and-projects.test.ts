import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getPhoneNavigationBackTarget,
  getPhoneNavigationDirection,
  getPhoneNavigationScreen,
  getPhoneTabRootPath,
  isPhoneTabRoot,
  resolvePhoneNavigationBackAction,
} from '../src/navigation/phone-navigation'

test('the channel stack gives a reply thread its own screen depth', () => {
  assert.equal(getPhoneNavigationScreen('/unread-messages')?.depth, 1)
  assert.deepEqual(getPhoneNavigationBackTarget('/unread-messages'), {
    label: 'Back to Channels',
    pathname: '/channels',
  })
  assert.equal(getPhoneNavigationScreen('/channels/chan_a')?.depth, 1)
  assert.equal(
    getPhoneNavigationScreen('/channels/chan_a/threads/thread_a/replies/message_a')?.depth,
    2,
  )
  // Details — General at `/info`, People at `/info/members` — is one screen.
  assert.equal(getPhoneNavigationScreen('/channels/chan_a/info')?.depth, 2)
  assert.equal(getPhoneNavigationScreen('/channels/chan_a/info/members')?.depth, 2)
  assert.equal(getPhoneNavigationScreen('/channels/chan_a/info/members/add')?.depth, 3)
  assert.deepEqual(getPhoneNavigationBackTarget('/channels/chan_a/info'), {
    label: 'Back to conversation',
    pathname: '/channels/chan_a',
  })
  assert.deepEqual(
    getPhoneNavigationBackTarget('/channels/chan_a/threads/thread_a/replies/message_a'),
    {
      label: 'Back to conversation',
      pathname: '/channels/chan_a',
    },
  )
  assert.deepEqual(getPhoneNavigationBackTarget('/channels/chan_a/info/members'), {
    label: 'Back to conversation',
    pathname: '/channels/chan_a',
  })
  assert.deepEqual(getPhoneNavigationBackTarget('/channels/chan_a/info/members/add'), {
    label: 'Back to People',
    pathname: '/channels/chan_a/info/members',
  })
  // Each step deeper animates; stepping back reverses.
  assert.equal(
    getPhoneNavigationDirection(
      '/channels/chan_a',
      '/channels/chan_a/threads/thread_a/replies/message_a',
    ),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection(
      '/channels/chan_a/threads/thread_a/replies/message_a',
      '/channels/chan_a',
    ),
    'back',
  )
  assert.equal(getPhoneNavigationDirection('/channels/chan_a', '/channels/chan_a/info'), 'forward')
  // Details' General and People are one screen: a section switch never slides.
  assert.equal(getPhoneNavigationDirection('/channels/chan_a/info', '/channels/chan_a/info/members'), null)
  assert.equal(getPhoneNavigationDirection('/channels/chan_a/info/members/add', '/channels/chan_a/info/members'), 'back')
})

test('the one project overview returns to the channel it was opened from', () => {
  // Opened from the Channels sidebar it is a push across sections, so Back
  // pops to the conversation it left (§8's origin rule) and says only "Back";
  // there is no `parent: 'origin'` on the row, whose declared parent — the
  // Projects list — stays what a cold link falls back to.
  assert.deepEqual(resolvePhoneNavigationBackAction('/projects/proj_a', '/channels/chan_a'), {
    mode: 'pop',
    to: '/channels/chan_a',
  })
  assert.deepEqual(resolvePhoneNavigationBackAction('/projects/proj_a', null), {
    mode: 'replace',
    to: '/projects',
  })
  assert.deepEqual(resolvePhoneNavigationBackAction('/projects/proj_a', '/projects'), {
    mode: 'pop',
    to: '/projects',
  })
})

test('same project tab or sibling item at the same semantic key/depth never animates', () => {
  // The whole channel stack of one channel is one screen identity…
  const conversation = getPhoneNavigationScreen('/channels/chan_a')
  const addMembers = getPhoneNavigationScreen('/channels/chan_a/info/members/add')
  assert.equal(conversation?.key, addMembers?.key)
  // …shared with sibling channels: switching channels swaps content in place.
  assert.equal(conversation?.key, getPhoneNavigationScreen('/channels/chan_b')?.key)
  // Same-depth siblings inside that screen have no direction: no animation.
  assert.equal(getPhoneNavigationDirection('/channels/chan_a', '/channels/chan_b'), null)
  assert.equal(
    getPhoneNavigationDirection('/channels/chan_a/info', '/channels/chan_b/info'),
    null,
  )

  // Project tabs are one screen: board → docs → settings never animates.
  const board = getPhoneNavigationScreen('/projects/proj_a/board')
  assert.equal(board?.key, getPhoneNavigationScreen('/projects/proj_a/docs')?.key)
  assert.equal(board?.key, getPhoneNavigationScreen('/projects/proj_a/settings')?.key)
  assert.equal(getPhoneNavigationDirection('/projects/proj_a/board', '/projects/proj_a/docs'), null)
  // And sibling projects share the identity too.
  assert.equal(board?.key, getPhoneNavigationScreen('/projects/proj_b')?.key)

  // Knowledge spaces keep one identity across spaces; views are per-view.
  const spaceA = getPhoneNavigationScreen('/knowledge-base/spaces/space_a')
  assert.equal(spaceA?.key, getPhoneNavigationScreen('/knowledge-base/spaces/space_b')?.key)
  assert.notEqual(
    getPhoneNavigationScreen('/knowledge-base/views/view_a')?.key,
    getPhoneNavigationScreen('/knowledge-base/views/view_b')?.key,
  )
  // A space ↔ view switch is same-depth: still no route transition.
  assert.equal(
    getPhoneNavigationDirection('/knowledge-base/spaces/space_a', '/knowledge-base/views/view_a'),
    null,
  )
})

test('projects: root depth0 and the project (all tabs) depth1', () => {
  assert.equal(getPhoneNavigationScreen('/projects')?.depth, 0)
  assert.equal(getPhoneNavigationScreen('/projects/proj_a')?.depth, 1)
  assert.equal(getPhoneNavigationScreen('/projects/proj_a/settings')?.depth, 1)
  // Computers left the project's sections for Settings: its old address is
  // no screen at all.
  assert.equal(getPhoneNavigationScreen('/projects/proj_a/executors'), null)
  assert.deepEqual(getPhoneNavigationBackTarget('/projects/proj_a/backlog'), {
    label: 'Back to Projects',
    pathname: '/projects',
  })
})

test('a board’s settings return to wherever they were opened from', () => {
  const board = '/projects/proj_a/board'
  const settings = '/projects/proj_a/settings'
  const boardSettings = '/projects/proj_a/boards/board_a/settings?tab=watchers'

  // The board directory became Settings › Boards: its old address is gone.
  assert.equal(getPhoneNavigationScreen('/projects/proj_a/boards'), null)
  assert.equal(getPhoneNavigationScreen(boardSettings)?.section, 'projects')
  assert.equal(getPhoneNavigationScreen(boardSettings)?.depth, 2)
  assert.deepEqual(getPhoneNavigationBackTarget(boardSettings), {
    label: 'Back to Settings',
    pathname: settings,
  })
  assert.equal(getPhoneNavigationDirection(settings, boardSettings), 'forward')
  assert.equal(getPhoneNavigationDirection(board, boardSettings), 'forward')
  assert.equal(getPhoneNavigationDirection(boardSettings, settings), 'back')
  // Reached from Settings › Boards, from the board's Configure menu and from
  // a board just created: Back is the real predecessor (`parent: 'origin'`).
  assert.deepEqual(resolvePhoneNavigationBackAction(boardSettings, settings), { mode: 'pop', to: settings })
  assert.deepEqual(resolvePhoneNavigationBackAction(boardSettings, board), { mode: 'pop', to: board })
  assert.deepEqual(resolvePhoneNavigationBackAction(boardSettings, null), { mode: 'replace', to: settings })
})

// /threads and /unread-messages resolved to no screen at all: they rendered
// outside the phone stack, lost every retained screen beneath them, and their
// Back read "Back to Channels" whatever section the reader came from.
test('/threads and /unread-messages are Channels lists one step in from the root', () => {
  for (const pathname of ['/threads', '/unread-messages']) {
    const screen = getPhoneNavigationScreen(pathname)
    assert.equal(screen?.section, 'channels', pathname)
    assert.equal(screen?.depth, 1, pathname)
    assert.equal(getPhoneTabRootPath(pathname), '/channels', pathname)
    assert.equal(isPhoneTabRoot(pathname), false, pathname)
    assert.deepEqual(getPhoneNavigationBackTarget(pathname), {
      label: 'Back to Channels',
      pathname: '/channels',
    }, pathname)
    assert.equal(getPhoneNavigationDirection('/channels', pathname), 'forward', pathname)
    assert.equal(getPhoneNavigationDirection(pathname, '/channels'), 'back', pathname)
  }
})

test('Alerts and Feedback return to the caller, with separate cold-link destinations', () => {
  for (const [pathname, section, label] of [
    ['/alerts', 'channels', 'Back to Channels'], ['/feedback', 'admin', 'Back to Admin'],
  ] as const) {
    const screen = getPhoneNavigationScreen(pathname)
    assert.equal(screen?.section, section, pathname)
    assert.equal(screen?.depth, 1, pathname)
    assert.equal(getPhoneTabRootPath(pathname), `/${section}`, pathname)
    assert.deepEqual(getPhoneNavigationBackTarget(pathname), { label, pathname: `/${section}` }, pathname)
    for (const from of ['/channels/chan_a', '/projects/p1']) {
      assert.deepEqual(resolvePhoneNavigationBackAction(pathname, from), { mode: 'pop', to: from }, pathname)
    }
    assert.deepEqual(resolvePhoneNavigationBackAction(pathname, null), {
      mode: 'replace', to: `/${section}`,
    }, pathname)
  }
})

test('compose is a Flow pushed over the Channels root, not a conversation', () => {
  const compose = getPhoneNavigationScreen('/channels/new')
  assert.equal(compose?.section, 'channels')
  assert.equal(compose?.depth, 1)
  assert.notEqual(compose?.key, getPhoneNavigationScreen('/channels/chan_a')?.key)
  assert.equal(getPhoneNavigationDirection('/channels', '/channels/new'), 'forward')
  assert.equal(getPhoneNavigationDirection('/channels/new', '/channels'), 'back')
  // Opening compose from a conversation is a same-depth swap, never a push.
  assert.equal(getPhoneNavigationDirection('/channels/chan_a', '/channels/new'), null)
  assert.deepEqual(getPhoneNavigationBackTarget('/channels/new'), {
    label: 'Back to Channels',
    pathname: '/channels',
  })
})

test('thread Details use the same registry with exact cold Back and one replacing section screen', () => {
  const origin = '/channels/c1/threads/t1'
  const details = `${origin}/info`
  assert.equal(getPhoneNavigationScreen(details)?.depth, 3)
  assert.equal(getPhoneNavigationScreen(`${details}/members/add`)?.depth, 4)
  assert.deepEqual(getPhoneNavigationBackTarget(details), { label: 'Back to conversation', pathname: origin })
  assert.deepEqual(getPhoneNavigationBackTarget(`${details}/members/add`),
    { label: 'Back to People', pathname: `${details}/members` })
  assert.equal(getPhoneNavigationDirection(details, `${details}/members`), null)
})
