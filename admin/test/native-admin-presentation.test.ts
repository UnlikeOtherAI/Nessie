import assert from 'node:assert/strict'
import test from 'node:test'
import { AdminPresentation, type AdminScreen } from '../src/lib/native-admin-presentation'

test('only live commands on the latest uncovered screen run, including after a bridge replay', () => {
  const source = new AdminPresentation('/admin/agents')
  const wire: string[] = []
  const calls: string[] = []
  const row = (name: string): AdminScreen => ({
    title: 'Agents', items: [{ kind: 'row', id: name, label: name, run: () => calls.push(name) }],
  })
  source.publish(row('One'))
  const disconnect = source.connect(payload => wire.push(payload))
  source.publish(row('One'))
  assert.equal(wire.length, 1)
  source.perform('1:1')
  source.publish(row('Two'))
  source.perform('1:1')
  for (const bad of ['2:0', '2:2', '1:1:2', '2:1x', 'toString', '2:-1']) source.perform(bad)
  assert.deepEqual(calls, ['One'])
  source.perform('2:1')
  source.publish({ ...row('Two'), sheet: {
    title: 'Confirm', close: () => calls.push('close'),
    items: [{ id: 'disabled', label: 'Wait', kind: 'button', disabled: true, run: () => calls.push('disabled') },
      { id: 'confirm', label: 'OK', kind: 'button', run: () => calls.push('confirm') }],
  } })
  const snapshot = JSON.parse(wire.at(-1)!)
  assert.equal(snapshot.path, '/admin/agents')
  assert.equal(snapshot.screen.items[0].run, 0)
  assert.equal(snapshot.screen.sheet.items[0].run, undefined)
  source.perform('2:1')
  source.perform('3:' + snapshot.screen.sheet.items[1].run)
  disconnect()
  source.perform('3:' + snapshot.screen.sheet.close)
  assert.deepEqual(calls, ['One', 'Two', 'confirm'])
  const reconnect = source.connect(payload => wire.push(payload))
  assert.equal(wire.at(-1), wire.at(-2))
  source.perform('3:' + snapshot.screen.sheet.close)
  reconnect()
  assert.equal(calls.at(-1), 'close')
})

test('form commands validate the complete current form and reject unrelated fields or stale scopes', () => {
  const source = new AdminPresentation('/admin/site-agents/new')
  const saved: unknown[] = []
  const publications: string[] = []
  const disconnect = source.connect(wire => publications.push(wire))
  source.publish({ title: 'Setup', items: [
    { kind: 'field', form: 'setup', id: 'name', label: 'Name', limit: 12, value: '' },
    { kind: 'toggle', form: 'setup', id: 'enabled', label: 'Enabled', value: 'false' },
    { kind: 'field', form: 'other', id: 'tenant', label: 'Tenant', value: '' },
    { kind: 'submit', form: 'setup', id: 'save', label: 'Save', run: values => saved.push(values) },
  ] })
  const key = '1:' + JSON.parse(publications[0]!).screen.items[3].run
  const input = { name: 'Příliš: žluť', enabled: 'true' }
  source.perform(key)
  source.perform(key + ':{')
  for (const bad of [null, [], 'a', {}, { name: 'A' }, { ...input, tenant: 'x' }, { ...input, teamId: 'x' },
    { ...input, name: 'a'.repeat(13) }, { ...input, enabled: 'yes' }, { ...input, name: 0 }]) {
    source.perform(key + ':' + JSON.stringify(bad))
  }
  assert.deepEqual(saved, [])
  source.perform(key + ':' + JSON.stringify(input))
  disconnect()
  source.perform(key + ':' + JSON.stringify(input))
  assert.deepEqual(saved, [input])
})

test('native schedules accept only valid timestamps on the visible form', () => {
  const session = new AdminPresentation('/admin/personal/status/current')
  const calls: string[] = []
  session.connect(() => undefined)
  session.publish({ title: 'Status', items: [
    { kind: 'time', id: 'from', form: 'plan', label: 'Start', value: '0' },
    { kind: 'dateTime', id: 'ends', form: 'plan', label: 'End', value: '60000' },
    { kind: 'submit', id: 'save', form: 'plan', label: 'Save', run: values => calls.push(String(values.ends)) },
  ] })
  for (const from of ['today', 'NaN', '1e99', '9999999999999999', '', '1.5']) {
    session.perform('1:1:' + JSON.stringify({ from, ends: '60000' }))
  }
  session.perform('1:1:' + JSON.stringify({ from: '0', ends: '60000' }))
  assert.deepEqual(calls, ['60000'])
})

test('instant preferences accept only current, enabled switches and valid times', () => {
  const page = new AdminPresentation('/admin/personal/notifications')
  const actions: (string | number)[] = []
  let wire = ''
  page.connect(snapshot => { wire = snapshot })
  page.publish({ title: 'Notifications', items: [
    { id: 'safety', kind: 'switchRow', checked: true, label: 'Always on' },
    { id: 'enabled', kind: 'switchRow', checked: false, label: 'Quiet hours', run: () => actions.push('quiet') },
    { id: 'clock', kind: 'clock', label: 'End', value: '0', run: time => actions.push(time) },
  ] })

  const { revision, screen } = JSON.parse(wire)
  assert.equal(screen.items[0].run, undefined)
  const toggle = revision + ':' + screen.items[1].run
  const clock = revision + ':' + screen.items[2].run
  for (const invalid of ['1:0', '1:3', toggle + ':0', clock, clock + ':12:01', clock + ':1.1',
    clock + ':9999999999999999']) page.perform(invalid)
  assert.deepEqual(actions, [])
  page.perform(toggle)
  page.perform(clock + ':60000')
  page.publish({ title: 'Notifications', items: [] })
  page.perform(clock + ':70000')
  assert.deepEqual(actions, ['quiet', 60000])
})

test('only the visible autosaving form receives complete, valid draft changes', () => {
  const bridge = new AdminPresentation('/admin/agents')
  let wire = ''
  const calls: string[] = []
  bridge.connect(snapshot => { wire = snapshot })
  bridge.publish({ title: 'Edit', items: [
    { id: 'name', form: 'edit', kind: 'field', value: '', limit: 8, label: 'Name',
      run: values => calls.push(String(values.name)) },
    { id: 'note', form: 'edit', kind: 'area', value: '', label: 'Note' },
    { id: 'off', form: 'edit', kind: 'field', disabled: true, value: 'fixed', label: 'Off', run: () => calls.push('bad') },
  ] })
  const { revision, screen } = JSON.parse(wire)
  assert.equal(screen.items[2].run, undefined)
  const action = revision + ':' + screen.items[0].run + ':'
  const good = { name: 'Review', note: 'Check this.', off: 'fixed' }
  for (const bad of [{ name: 'Review' }, { ...good, other: 'x' }, { ...good, off: '' }, { ...good, name: '123456789' }]) {
    bridge.perform(action + JSON.stringify(bad))
  }
  bridge.perform(action + JSON.stringify(good))
  bridge.publish({ title: 'Done', items: [] })
  bridge.perform(action + JSON.stringify(good))
  assert.deepEqual(calls, ['Review'])
})

test('a file selected before the picker was disabled cannot change the draft', () => {
  const bridge = new AdminPresentation('/admin/automations')
  const received: unknown[] = []
  let wire = ''
  bridge.connect(snapshot => { wire = snapshot })
  const publish = (disabled: boolean) => bridge.publish({ title: 'Import', items: [
    { id: 'file', kind: 'workflowFile', label: 'File', detail: '.json', error: 'Invalid file',
      disabled, run: receipt => received.push(receipt) },
  ] })
  publish(false)
  const before = JSON.parse(wire)
  const upload = before.revision + ':' + before.screen.items[0].run + ':{"file":"test"}'
  bridge.perform(upload)
  publish(true)
  assert.equal(JSON.parse(wire).screen.items[0].run, undefined)
  bridge.perform(upload)
  assert.deepEqual(received, [{ file: 'test' }])
})

test('locked file pickers finish only the active read and reject a repeated selection', () => {
  for (const kind of ['workflowFile', 'newsImage', 'signatureImage', 'smsEvidence',
    'teamAvatar', 'profileAvatar', 'themeArchive'] as const) {
    const bridge = new AdminPresentation('/admin/automations')
    const received: unknown[] = []
    let wire = ''
    bridge.connect(snapshot => { wire = snapshot })
    const publish = (selected: string) => bridge.publish({ title: 'Upload', items: [
      { id: 'file', kind, label: 'File', detail: 'Select', error: 'Invalid', disabled: true, selected,
        run: value => received.push(value) },
    ] })
    const command = () => {
      const { revision, screen } = JSON.parse(wire)
      return revision + ':' + screen.items[0].run + ':'
    }
    publish('first')
    const old = command()
    publish('second')
    const active = command()
    bridge.perform(old + '{"attempt":"first"}')
    bridge.perform(active + '{"attempt":"first"}')
    bridge.perform(active + '{"picked":true}')
    bridge.perform(active + '{"attempt":"second","picked":false}')
    bridge.perform(active + '{"attempt":"second","name":"report"}')
    bridge.perform(active + '{"attempt":"second","name":"duplicate"}')
    publish('second')
    bridge.perform(command() + '{"attempt":"second","name":"replayed"}')
    assert.deepEqual(received, [{ attempt: 'second', name: 'report' }], kind)
    publish('third')
    bridge.perform(command() + '{"attempt":"third","name":"retry"}')
    assert.deepEqual(received.at(1), { attempt: 'third', name: 'retry' }, kind)
  }
})
