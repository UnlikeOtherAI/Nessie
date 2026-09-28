import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  parseStoredTicketDestination,
  resolveTicketBoardId,
  resolveTicketProjectId,
  ticketDestinationStorageKey,
} from '../src/facades/boards/ticket-destination.js'

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

const PROJECTS = [{ id: 'p-alpha' }, { id: 'p-beta' }]
const BOARDS = [
  { id: 'b-default', isDefault: true },
  { id: 'b-dev', isDefault: false },
]

test('the remembered project is offered while the person can still create in it', () => {
  assert.equal(resolveTicketProjectId({ boardId: null, projectId: 'p-beta' }, PROJECTS), 'p-beta')
  // Removed from the project, or the project is gone: start on the first one.
  assert.equal(resolveTicketProjectId({ boardId: null, projectId: 'p-gone' }, PROJECTS), 'p-alpha')
  assert.equal(resolveTicketProjectId(null, PROJECTS), 'p-alpha')
  assert.equal(resolveTicketProjectId(null, []), null)
})

test('the remembered board is used only on its own project, and only while it is live', () => {
  const stored = { boardId: 'b-dev', projectId: 'p-alpha' }
  assert.equal(resolveTicketBoardId(stored, 'p-alpha', BOARDS), 'b-dev')
  // Another project's board id means nothing here: that project's default.
  assert.equal(resolveTicketBoardId(stored, 'p-beta', BOARDS), 'b-default')
  // Archived or deleted since: the default board, where a create lands anyway.
  assert.equal(resolveTicketBoardId({ boardId: 'b-archived', projectId: 'p-alpha' }, 'p-alpha', BOARDS), 'b-default')
  assert.equal(resolveTicketBoardId(stored, 'p-alpha', undefined), null)
})

test('a stored destination is read defensively and kept per person and organisation', () => {
  assert.deepEqual(parseStoredTicketDestination({ boardId: 'b-dev', projectId: 'p-alpha' }), {
    boardId: 'b-dev',
    projectId: 'p-alpha',
  })
  assert.deepEqual(parseStoredTicketDestination({ boardId: 7, projectId: 'p-alpha' }), {
    boardId: null,
    projectId: 'p-alpha',
  })
  assert.equal(parseStoredTicketDestination({ boardId: 'b-dev' }), null)
  assert.equal(parseStoredTicketDestination('p-alpha'), null)
  assert.equal(parseStoredTicketDestination(null), null)
  assert.notEqual(ticketDestinationStorageKey('org-1', 'user-1'), ticketDestinationStorageKey('org-2', 'user-1'))
  assert.notEqual(ticketDestinationStorageKey('org-1', 'user-1'), ticketDestinationStorageKey('org-1', 'user-2'))
})

test('Create offers Ticket directly after Message, and only with a project to put it in', () => {
  const menu = read('layouts/admin-shell/CreateMenuTrigger.tsx')
  const message = menu.indexOf("t('create.message')")
  const ticket = menu.indexOf("t('create.ticket')")
  const channel = menu.indexOf("t('create.channel')")
  assert.ok(message !== -1 && message < ticket && ticket < channel)
  assert.match(menu, /\{onCreateTicket \? \(/)
  assert.match(menu, /create-menu-icon create-menu-icon-ticket/)
  assert.match(read('styles.css'), /\.create-menu-icon-ticket \{/)

  const shell = read('layouts/AdminShellLayout.tsx')
  const shellHook = read('layouts/admin-shell/useAdminShell.ts')
  // The rail and the native sheet take the same gate and the same handler.
  assert.equal(
    shell.split('onCreateTicket={shell.canCreateTicket ? shell.openCreateTicket : undefined}').length - 1,
    2,
  )
  assert.match(shellHook, /canCreateTicket: projects\.length > 0,/)
  assert.match(
    read('layouts/admin-shell/SidebarDialogs.tsx'),
    /<CreateTicketDialog onClose=\{onCloseCreateTicket\} open=\{createTicketOpen\} \/>/,
  )
})

test('the native sheet reaches the same handler and hears whether to offer Ticket', () => {
  const bridge = read('layouts/admin-shell/NativeCreationBridge.tsx')
  assert.match(bridge, /\} else if \(action === 'ticket'\) \{\n\s+onCreateTicket\?\.\(\)/)
  assert.match(bridge, /NATIVE_CREATION_OPTIONS_MESSAGE_TYPE = 'nessie:creation-options'/)
  assert.match(bridge, /postCreationOptions\(window as NativeCreationWindow, \{ suspended, ticket: offersTicket \}\)/)
  // Sign-out takes the row away with the shell.
  assert.match(bridge, /postCreationOptions\(window as NativeCreationWindow, \{ suspended: false, ticket: false \}\)/)
  // An open dialog stands the control down: the same modal count the iPad's column uses.
  assert.match(bridge, /useEffect\(\(\) => subscribeNativeChromeSuspended\(setSuspended\), \[\]\)/)
})

test('the ticket dialog asks where the ticket goes before anything that depends on it', () => {
  const dialog = read('components/features/projects/kanban/TaskDialog.tsx')
  const meta = dialog.indexOf('className="task-dialog-meta"')
  const destination = dialog.indexOf('<TaskDestinationFields')
  const priority = dialog.indexOf('<TaskPriorityField')
  const labels = dialog.indexOf('<TaskLabelsField')
  assert.ok(meta < destination && destination < priority && priority < labels)
  assert.match(dialog, /const pickDestination = !task && !projectId/)
  // The chosen board is the create's board, and a create waits until it is known.
  assert.match(dialog, /\.\.\.\(fieldsProjectId && homeBoardId \? \{ boardId: homeBoardId \} : \{\}\)/)
  assert.match(dialog, /\(!pickDestination \|\| destination\.ready\)/)
  // A change of project or board drops the labels that belonged to the old one.
  assert.match(
    dialog,
    /destination\.selectProject\(nextProjectId\)\n\s+patchDraft\(\{ fieldValues: \{\}, labelIds: \[\] \}\)/,
  )
  assert.match(dialog, /destination\.selectBoard\(nextBoardId\)\n\s+patchDraft\(\{ labelIds: \[\] \}\)/)

  const fields = read('components/features/projects/kanban/TaskDestinationFields.tsx')
  assert.match(fields, /\{boards\.length > 1 \? \(/)
  assert.doesNotMatch(fields, /noProject/)
})
