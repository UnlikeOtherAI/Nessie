import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import vm from 'node:vm'
import type { TeamPicker } from '../../modules/nessie-chat/catalogue.generated'
import {
  cancelTeamPickerScript, openTeamPickerScript, PAGE_PATIENCE_MS, PRESS_PATIENCE_MS, teamOfRow,
  TeamPickerSession, WAITING_OWNER, type TeamPickerSnapshot,
} from './native-team-picker-session'

const HERE = 'current:org-a:team-1'
const THERE = 'current:org-a:team-2'
const ELSEWHERE = 'user-b:org-b:team-3'
const row = (id: string, over: Partial<TeamPicker['teams'][number]> = {}) =>
  ({ id, title: id, selected: id === HERE, busy: false, ...over })
const picker = (over: Partial<TeamPicker> = {}): TeamPicker => ({
  title: 'Teams', closeLabel: 'Close', loading: false, busy: false, emptyLabel: 'No teams',
  invitationsTitle: 'Invitations', acceptLabel: 'Accept', acceptingLabel: 'Accepting…', addLabel: 'Add a team',
  teams: [row(HERE), row(THERE), row(ELSEWHERE)], invitations: [], ...over,
})
const page = (revision = 1, over: Partial<TeamPicker> = {}, owner = 'page-1'): TeamPickerSnapshot =>
  ({ owner, revision, model: picker(over) })

const open = () => {
  const said: string[] = []
  const session = new TeamPickerSession({
    command: (snapshot, id) => said.push(`${snapshot.owner}#${snapshot.revision} ${id}`),
    opening: team => said.push(team ? `opening ${team.team}` : 'opening nothing'),
    cancel: () => said.push('cancel'),
    changed: () => undefined,
  })
  const shown = () => session.shown
  const busy = () => shown()?.model.teams.filter(team => team.busy).map(team => team.id)
  return { said, session, shown, busy }
}

test('the sheet is up from the press, before the page has anything to put in it', () => {
  const { session, shown } = open()
  assert.equal(shown(), null)
  assert.equal(session.request(), true, 'the page has to be asked')
  assert.equal(shown()?.owner, WAITING_OWNER)
  assert.equal(shown()?.model.loading, true)
  assert.equal(session.request(), false, 'a second press while it is up asks for nothing')
  session.receive(page())
  assert.deepEqual(shown(), page())
  session.forget()
})

test('the next opening shows the teams it had last at once', () => {
  const { session, said, shown } = open()
  session.request()
  session.receive(page(1, { teams: [row(HERE), row(THERE, { busy: true })], busy: true, error: 'No connection' }))
  session.press('page-1', 'close')
  assert.deepEqual(said, ['page-1#1 close'])
  assert.equal(shown(), null, 'closing does not wait for the page')
  session.receive(page(2))
  assert.equal(shown(), null, 'a last update of the closed picker does not bring it back')
  session.withdraw('page-1')

  session.request()
  const kept = shown()?.model
  assert.deepEqual(kept?.teams, [row(HERE), row(THERE)])
  assert.equal(kept?.busy, false)
  assert.equal(kept?.error, undefined)
  session.forget()
})

test('a team pressed while the page loads is opened when its own rows arrive', () => {
  const { session, said, busy, shown } = open()
  session.request()
  session.receive(page())
  session.withdraw('page-1')
  session.request()
  session.press(WAITING_OWNER, THERE)
  assert.deepEqual(busy(), [THERE], 'the pressed row answers at once')
  assert.deepEqual(said, [])
  session.documentLeft()
  assert.equal(shown()?.owner, WAITING_OWNER, 'a page that loads again keeps the question open')

  session.receive(page(1, { teams: [row(HERE)], loading: true }, 'page-2'))
  assert.deepEqual(said, [], 'the row is not there yet')
  session.receive(page(2, {}, 'page-2'))
  assert.deepEqual(said, ['opening team-2', 'page-2#2 ' + THERE])
  session.receive(page(3, {}, 'page-2'))
  assert.equal(said.length, 2, 'it is asked for once')
  session.forget()
})

test('a team pressed on kept rows is opened however long the page takes', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { session, said, busy } = open()
    session.request()
    session.receive(page())
    session.withdraw('page-1')
    session.request()
    mock.timers.tick(PAGE_PATIENCE_MS * 2)
    session.press(WAITING_OWNER, THERE)
    session.documentLeft()
    mock.timers.tick(PAGE_PATIENCE_MS * 10)
    assert.deepEqual(busy(), [THERE])
    session.receive(page(1, {}, 'page-2'))
    assert.deepEqual(said, ['opening team-2', 'page-2#1 ' + THERE])
    session.forget()
  } finally {
    mock.timers.reset()
  }
})

test('the header can name the next team as its row does', () => {
  const opened: unknown[] = []
  const session = new TeamPickerSession({
    command: () => undefined, opening: team => opened.push(team), cancel: () => undefined, changed: () => undefined,
  })
  session.request()
  session.receive(page(1, { teams: [row(HERE), row(THERE, { title: 'Design', image: 'https://a.example/t.png' })] }))
  session.press('page-1', THERE)
  assert.deepEqual(opened,
    [{ user: null, organization: 'org-a', team: 'team-2', name: 'Design', photo: 'https://a.example/t.png' }])
  session.forget()
})

test('a press is handed over with the revision that is on screen, however often that rises', () => {
  const { session, said } = open()
  session.request()
  session.receive(page(1))
  session.receive(page(2))
  session.press('page-1', ELSEWHERE)
  assert.deepEqual(said, ['opening team-3', 'page-1#2 ' + ELSEWHERE])
  session.forget()
})

test('a kept row that is gone lets go when every account has been read', () => {
  const { session, said, busy } = open()
  session.request()
  session.receive(page())
  session.withdraw('page-1')
  session.request()
  session.press(WAITING_OWNER, THERE)
  session.receive(page(1, { teams: [row(HERE)] }, 'page-2'))
  assert.deepEqual(said, [])
  session.receive(page(2, {}, 'page-2'))
  assert.deepEqual(said, [], 'a press that was let go does not switch later')
  assert.deepEqual(busy(), [])
  session.forget()
})

test('after a switch the kept rows name the new team, and another account\'s are read again', () => {
  const { session, shown } = open()
  session.request()
  session.receive(page())
  session.press('page-1', THERE)
  session.withdraw('page-1')
  assert.equal(shown(), null)
  session.request()
  assert.deepEqual(shown()?.model.teams.map(team => [team.id, team.selected]),
    [[THERE, true], [HERE, false], [ELSEWHERE, false]])
  session.receive(page(1, {}, 'page-2'))
  session.press('page-2', ELSEWHERE)
  session.documentLeft()
  assert.equal(shown(), null, 'the switch goes on in the next document')
  session.request()
  assert.deepEqual(shown()?.model.teams, [])
  session.forget()
})

test('a switch that fails leaves the rows free, and a press nobody answers does too', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { session, said, busy } = open()
    session.request()
    session.receive(page())
    session.press('page-1', THERE)
    session.receive(page(2, { busy: true }))
    mock.timers.tick(PRESS_PATIENCE_MS)
    assert.deepEqual(busy(), [THERE], 'the page is still at it')
    session.receive(page(3, { error: 'No connection' }))
    assert.deepEqual(busy(), [])
    assert.equal(said.at(-1), 'opening nothing')

    session.press('page-1', THERE)
    session.receive(page(4, { error: 'No connection' }))
    assert.deepEqual(busy(), [THERE], 'what the sheet already said does not answer the new press')
    mock.timers.tick(PRESS_PATIENCE_MS)
    assert.deepEqual(busy(), [])
  } finally {
    mock.timers.reset()
  }
})

test('a sheet closed before the page answered closes the page\'s picker when it opens', () => {
  const { session, said, shown } = open()
  session.request()
  session.press(WAITING_OWNER, 'close')
  assert.equal(shown(), null)
  session.receive(page())
  assert.equal(shown(), null)
  assert.deepEqual(said, ['cancel', 'page-1#1 close'])
  session.withdraw('page-1')
  session.receive(page(1, {}, 'page-2'))
  assert.equal(shown()?.owner, 'page-2', 'the page can open its picker by itself')
  session.forget()
})

test('the team the person is in closes the sheet, whether or not the page is there', () => {
  const { session, said, shown } = open()
  session.request()
  session.receive(page())
  session.press('page-1', HERE)
  assert.equal(shown(), null)
  assert.deepEqual(said, ['page-1#1 close'])
  session.withdraw('page-1')

  session.request()
  session.press(WAITING_OWNER, HERE)
  assert.equal(shown(), null, 'nothing is waited for')
  session.receive(page(1, {}, 'page-2'))
  assert.deepEqual(said.slice(1), ['cancel', 'page-2#1 close'])
  session.forget()
})

test('a page that never answers does not leave an empty sheet up', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { session, said, shown } = open()
    session.request()
    mock.timers.tick(PAGE_PATIENCE_MS - 1)
    assert.notEqual(shown(), null)
    mock.timers.tick(1)
    assert.equal(shown(), null)
    assert.deepEqual(said, ['cancel'])
  } finally {
    mock.timers.reset()
  }
})

test('signing out forgets the teams', () => {
  const { session, shown } = open()
  session.request()
  session.receive(page())
  session.forget()
  assert.equal(shown(), null)
  session.request()
  assert.deepEqual(shown()?.model.teams, [])
  session.forget()
})

test('a row names the team it opens', () => {
  assert.deepEqual(teamOfRow(THERE), { user: null, organization: 'org-a', team: 'team-2' })
  assert.deepEqual(teamOfRow(ELSEWHERE), { user: 'user-b', organization: 'org-b', team: 'team-3' })
  for (const id of ['add', 'invite/example', 'current::team', 'a:b:c:d']) assert.equal(teamOfRow(id), null)
})

test('the page\'s toggle is pressed once per request, whenever it appears', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const pressed: number[] = []
    const window: Record<string, unknown> = {}
    const run = (script: string) => vm.runInNewContext(script, { window, setTimeout, Date })
    run(openTeamPickerScript(1))
    run(openTeamPickerScript(1))
    mock.timers.tick(500)
    window.__nessieToggleTeamMenu = (left: number) => pressed.push(left)
    mock.timers.tick(100)
    assert.deepEqual(pressed, [16])
    run(openTeamPickerScript(1))
    assert.deepEqual(pressed, [16], 'the same request does not close what it opened')
    run(openTeamPickerScript(2))
    assert.deepEqual(pressed, [16, 16])

    delete window.__nessieToggleTeamMenu
    run(openTeamPickerScript(3))
    run(cancelTeamPickerScript)
    window.__nessieToggleTeamMenu = () => pressed.push(0)
    mock.timers.tick(1000)
    assert.deepEqual(pressed, [16, 16], 'a cancelled request opens nothing')
  } finally {
    mock.timers.reset()
  }
})
