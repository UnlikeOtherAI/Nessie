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
  assert.match(menu, /\{allowed\?\.includes\('projects'\) !== false && onCreateTicket \? \(/)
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
  // The dialog's code loads on demand, so it is mounted only while it is open.
  const dialogs = read('layouts/admin-shell/SidebarDialogs.tsx')
  assert.match(dialogs, /import\('\.\.\/\.\.\/components\/features\/projects\/kanban\/CreateTicketDialog'\)/)
  assert.match(dialogs, /\{createTicketOpen \? \(\s+<Suspense fallback=\{null\}>\s+<CreateTicketDialog /)
  assert.match(dialogs, /<CreateTicketDialog onClose=\{onCloseCreateTicket\} open \/>/)
  assert.match(dialogs, /preloadWhenIdle\(CreateTicketDialog\)/)
})

test('the native sheet reaches the same handler and hears whether to offer Ticket', () => {
  const bridge = read('layouts/admin-shell/NativeCreationBridge.tsx')
  assert.match(bridge, /\} else if \(action === 'ticket'\) \{\n\s+onCreateTicket\?\.\(\)/)
  assert.match(bridge, /NATIVE_CREATION_OPTIONS_MESSAGE_TYPE = 'nessie:creation-options'/)
  assert.match(
    bridge,
    new RegExp(
      'postCreationOptions\\(window as NativeCreationWindow, '
      + '\\{\\s+project: offersProject, suspended, ticket: offersTicket, website: offersWebsite,\\s+\\}\\)',
    ),
  )
  // Sign-out takes the row away with the shell.
  assert.match(
    bridge,
    new RegExp('postCreationOptions\\(window as NativeCreationWindow, \\{\\s+'
      + 'project: false, suspended: false, ticket: false, website: false,\\s+\\}\\)'),
  )
  // An open dialog stands the control down: the same modal count the iPad's column uses.
  assert.match(bridge, /useEffect\(\(\) => subscribeNativeChromeSuspended\(setSuspended\), \[\]\)/)
})

test('the ticket dialog asks where the ticket goes before anything that depends on it', () => {
  const dialog = read('components/features/projects/kanban/TaskDialog.tsx')
  // The right column is its own component (TaskDialogMeta), in the dialog's meta slot.
  const metaColumn = read('components/features/projects/kanban/TaskDialogMeta.tsx')
  const meta = metaColumn.indexOf('className="task-dialog-meta"')
  const destination = metaColumn.indexOf('<TaskDestinationFields')
  const type = metaColumn.indexOf('<TaskTypeField')
  const priority = metaColumn.indexOf('<TaskPriorityField')
  const labels = metaColumn.indexOf('<TaskLabelsField')
  assert.ok(meta < destination && destination < type && type < priority && priority < labels)
  assert.match(dialog, /const pickDestination = !task && !projectId/)
  assert.match(dialog, /<TaskDialogMeta/)
  // The chosen board is the create's board, and a create waits until it is known.
  const create = read('components/features/projects/kanban/useTaskDialogCreate.ts')
  assert.match(dialog, /destination: \{ projectId: fieldsProjectId, boardId: homeBoardId \}/)
  assert.match(create,
    /\.\.\.\(destination\.projectId && destination\.boardId \? \{ boardId: destination\.boardId \} : \{\}\)/)
  assert.match(dialog, /\(!pickDestination \|\| destination\.ready\)/)
  // A change of project or board drops the labels and the type that belonged
  // to the old one: either would be refused on the new board.
  assert.match(
    metaColumn,
    new RegExp(String.raw`destination\.selectProject\(nextProjectId\)\n\s+`
      + String.raw`patchDraft\(\{ fieldValues: \{\}, labelIds: \[\], parentTaskId: null, typeId: null \}\)`),
  )
  assert.match(
    metaColumn,
    /destination\.selectBoard\(nextBoardId\)\n\s+patchDraft\(\{ labelIds: \[\], parentTaskId: null, typeId: null \}\)/,
  )
  // Until the Create menu's ticket has a board, its type waits for one.
  assert.match(metaColumn, /boardId=\{pickDestination \? destination\.boardId : labelsBoardId\}/)

  const fields = read('components/features/projects/kanban/TaskDestinationFields.tsx')
  assert.match(fields, /\{boards\.length > 1 \? \(/)
  assert.doesNotMatch(fields, /noProject/)
})

test('a create is made whether or not the caller listens for it', () => {
  const dialog = read('components/features/projects/kanban/TaskDialog.tsx')
  // An optional call skips its arguments when there is nothing to call:
  // `onCreated?.(await …)` created nothing for the board's New task.
  const create = read('components/features/projects/kanban/useTaskDialogCreate.ts')
  assert.doesNotMatch(dialog, /\?\.\(\s*await\b/)
  assert.doesNotMatch(create, /\?\.\(\s*await\b/)
  assert.match(create, /created = await createTask\.mutateAsync\(create\)\n\s+input\.onCreated\?\.\(created\)/)
})

test('create-mode empty-title validation uses create copy rather than edit-mode held-title copy', () => {
  const dialog = read('components/features/projects/kanban/TaskDialog.tsx')
  assert.match(dialog, /isEdit && autosave\.titleHeld \? t\('taskDialog\.titleRequired'\)/)
  assert.match(dialog, /!isEdit && attemptedCreate && !title\.trim\(\) \? t\('taskDialog\.titleRequiredCreate'\)/)
})
