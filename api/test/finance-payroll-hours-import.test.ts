import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { base, requireDb, setup } from './finance-payroll.fixture.js'

requireDb('signed hours import previews dated rates, commits once and retains original source and undo history', async t => {
  const f = await setup(t, { signed: true }), { employeeId, periodId, termId } = await f.draft(null, f.seed)
  const root = base + '/imports/hours-' + periodId
  const source = { name:'clock.tsv', bytes:Buffer.from('Pay number\tDate\tNormal hours\tNight\n' +
    'EMP-42\t2027-01-03\t2.5\t1\nEMP-42\t2027-01-04\t3\t').toString('base64') }
  const post = (step:string, payload:object) => f.app.inject({ method:'POST', url:root + '/' + step,
    headers:{ origin:'https://test.nessie.test' }, payload })
  const checked = async (step:string, payload:object) => {
    const response = await post(step, payload)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data
  }
  const signedBefore = f.authorities[0]!.state.signedRequests
  const inspected = await checked('inspect', { source })
  assert.ok(f.authorities[0]!.state.signedRequests > signedBefore)
  assert.deepEqual(inspected.mapping, ['number','date','normalHours','ignore'])
  const choices = { mapping:['number','date','normalHours','extraHours'], decisions:[], total:null }
  const preview = () => checked('check', { source, choices })
  assert.deepEqual((await preview()).rows.map((r:{ status:string }) => r.status), ['terms','terms'])
  await f.db.payrollTimeRate.create({ data:{ bookId:f.book.id, employeeId, termId,
    rates:{ normal:'12', extra:[{kind:'Night',rate:'17'}] } } })
  const plan = await preview(), key = randomUUID()
  assert.ok(plan.token)
  const input = { choices, source, token:plan.token, key }
  assert.equal((await checked('apply', input)).id, key)
  assert.equal((await checked('apply', input)).id, key)
  const rows = await f.db.payrollTimeDay.findMany({ where:{ periodId }, orderBy:{ workedOn:'asc' } })
  assert.deepEqual(rows.map(r => r.source), [2,3].map(row => ({ importId:key, filename:source.name, row })))
  assert.deepEqual(rows[0]!.hours, { normalHours:'2.5', extraHours:[{kind:'Night',hours:'1'}] })
  assert.equal((await preview()).token, null)
  const historic = await f.app.inject(root + '/history?id=' + key)
  assert.deepEqual(historic.json().data.source, source)
  await checked('undo', { key:randomUUID(), id:key })
  assert.equal((await f.app.inject(root + '/history')).json().data[0].undone, true)
  assert.equal(await f.db.payrollTimeDay.count({ where:{periodId,state:'void'} }), 2)
})

requireDb('staff hours import refuses restricted managers, missing grants and frozen periods', async t => {
  const f = await setup(t, { signed: true }), { periodId } = await f.draft(null, f.seed)
  const url = base + '/imports/hours-' + periodId + '/inspect'
  const inspect = () => f.app.inject({ method:'POST', url, headers:{origin:'https://test.nessie.test'},
    payload:{ source:{ name:'hours.csv',bytes:Buffer.from('Pay number,Date,Hours\nEMP-42,2027-01-06,1').toString('base64') } } })
  f.session.actor = await f.addActor(['runView','runEdit','peopleView'])
  assert.equal((await inspect()).statusCode, 403)
  f.session.actor = f.manager
  const where = { bookId:f.book.id, actorId:f.manager.actor.actorId }
  await f.db.payrollApproverLimit.create({ data:{ ...where, departmentIds:[] } })
  assert.equal((await inspect()).statusCode, 403)
  await f.db.payrollApproverLimit.delete({ where:{ bookId_actorId:where } })
  await f.db.payrollPeriod.update({ where:{id:periodId}, data:{status:'approved',version:{increment:1}} })
  assert.equal((await inspect()).statusCode, 409)
})

requireDb('hours undo rolls back the entire batch when a later row has been confirmed', async t => {
  const f = await setup(t, { signed: true }), { employeeId, periodId, termId } = await f.draft(null, f.seed)
  const bookId = f.book.id, actorId = f.manager.actor.actorId, id = randomUUID()
  const target = 'hours-' + periodId
  await f.db.$transaction(async tx => {
    const snapshots = []
    for (const row of [2,3]) {
      const data = { bookId, employeeId, termId, periodId, actorId, workedOn:new Date('2027-01-0' + row),
        hours:{ normalHours:'2', extraHours:[] }, revision:1, state:'entered', source:{importId:id,filename:'a.csv',row} }
      const recorded = await tx.payrollTimeDay.create({ data })
      snapshots.push({ employeeId, row, revisionId:recorded.id })
      if (row === 3) await tx.payrollTimeDay.create({ data:{ ...data, revision:2, state:'confirmed',
        source:{ previous:recorded.id } } })
    }
    await tx.payrollMutation.create({ data:{ bookId, key:id, resultId:id, actorId, action:'time_import',
      inputHash:'0'.repeat(64), command:{target,periodId,source:{name:'a.csv'},count:snapshots.length,snapshots} } })
  })
  const request = await f.app.inject({ method:'POST', url:base + '/imports/' + target + '/undo',
    headers:{origin:'https://test.nessie.test'}, payload:{id,key:randomUUID()} })
  assert.equal(request.statusCode, 409, request.body)
  assert.equal(await f.db.payrollTimeDay.count({ where:{periodId,state:'void'} }), 0)
  assert.equal(await f.db.payrollMutation.count({ where:{bookId,action:'time_undoImport'} }), 0)
})
