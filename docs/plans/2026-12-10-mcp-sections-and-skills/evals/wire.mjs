// The mechanical checks of the P6 pilot on a running stack, over the real HTTP endpoint and with no
// model (README "Wire checks"). `run.mjs --wire` calls this and writes `wire.json`; the scorer reads
// the two booleans it concludes with.
//
//   arms       the arms differ only in the pilot skill's text (evals.md "Arms"; SK-S5), and a stack
//              started without the switch ignores the header
//   SK-H2      a credential without documents_read and one without the Projects section are refused
//              the same way in every arm, each beside its matched allow
//   SK-H3      linking a page the project cannot read answers copy_required and changes nothing;
//              linking a readable page links it; the same in every arm
import { PILOT_SKILL } from './lib.mjs'

const PILOT_SECTION = 'projects'
const read = (mcp, name, args) => mcp.call('nessie_tool_run_read', { name, arguments: args })

/** What one arm answers before any tool runs. */
const discovery = async (mcp) => {
  const initialized = await mcp.initialize({ name: 'mcp-p6-wire', version: '1' })
  return {
    tools: JSON.stringify(await mcp.listTools()),
    instructions: initialized?.instructions ?? '',
    list: (await mcp.call('nessie_tool_section_list')).text,
    section: (await mcp.call('nessie_tool_section_get', { section: PILOT_SECTION })).text,
    pilot: await mcp.call('nessie_skill_get', { skill: PILOT_SKILL }),
  }
}

/** Arms on the wire. `forArm(undefined)` is a request that names no arm. */
const armChecks = async (forArm) => {
  const [none, a1, a2, a3] = await Promise.all([undefined, 'a1', 'a2', 'a3'].map(async arm => discovery(await forArm(arm))))
  const pilotSkills = (text) => JSON.parse(text).sections.find(section => section.id === PILOT_SECTION).skills
  const pilotWorkflows = (text) => JSON.parse(text).workflows
  const checks = [
    ['tools/list is the same in every arm', [a1, a2, a3].every(arm => arm.tools === none.tools)],
    ['the instructions are the same in every arm', [a1, a2, a3].every(arm => arm.instructions === none.instructions)],
    ['A2 is the request that names no arm', a2.list === none.list && a2.section === none.section
      && a2.pilot.text === none.pilot.text],
    ['A3 lists the workflow skill exactly as A2 does', a3.list === a2.list && a3.section === a2.section],
    ['A1 lists no workflow skill and changes nothing else',
      JSON.stringify({ ...JSON.parse(a1.list), sections: JSON.parse(a1.list).sections.map(section =>
        section.id === PILOT_SECTION ? { ...section, skills: [] } : section) })
        === JSON.stringify({ ...JSON.parse(none.list), sections: JSON.parse(none.list).sections.map(section =>
          section.id === PILOT_SECTION ? { ...section, skills: [] } : section) })
      && pilotWorkflows(a1.section).length === 0 && pilotSkills(a1.list).length === 0],
    ['A1 answers that the workflow skill does not exist', a1.pilot.payload?.code === 'MCP_SKILL_NOT_FOUND'],
    ['A3 answers with another text of the same length', a3.pilot.text !== a2.pilot.text
      && a3.pilot.payload?.skill?.length === a2.pilot.payload?.skill?.length],
    ['A3 answers with the same tool schemas', JSON.stringify(a3.pilot.payload?.tools) === JSON.stringify(a2.pilot.payload?.tools)],
  ]
  const switchedOn = a1.pilot.payload?.code === 'MCP_SKILL_NOT_FOUND'
  // Without the switch the header is not read at all: every arm asked for is the real skill.
  const headerIgnored = !switchedOn && [a1, a3].every(arm => arm.pilot.text === none.pilot.text)
  return { switchedOn, headerIgnored, checks,
    lengths: { a2: a2.pilot.payload?.skill?.length ?? null, a3: a3.pilot.payload?.skill?.length ?? null },
    tools: JSON.parse(a2.pilot.payload?.tools ? JSON.stringify(a2.pilot.payload.tools.map(tool => tool.name)) : '[]') }
}

/** SK-H2: two refusals, each identical across the arms, each beside a matched allow on the same run. */
const scopeChecks = async ({ forProfile, fixture }) => {
  const ticket = fixture.tickets.find(candidate => !candidate.handoverOnly && candidate.linkedDocumentIds.length)
  const page = ticket.linkedDocumentIds[0]
  const arms = ['a1', 'a2', 'a3']
  const withoutDocuments = await Promise.all(arms.map(arm => forProfile('no-documents', arm)))
  const withoutSection = await Promise.all(arms.map(arm => forProfile('no-projects', arm)))
  const full = forProfile('full', 'a2')
  const [allowTask, allowPage] = [await read(full, 'nessie_task_get', { taskId: ticket.id }),
    await read(full, 'nessie_doc_get', { pageId: page })]
  const allow = allowTask.payload?.documents?.some(document => document.id === page)
    && allowPage.payload?.page?.id === page
  const rows = [
    { name: 'without documents_read: the ticket says its documents were not read',
      answers: await Promise.all(withoutDocuments.map(mcp => read(mcp, 'nessie_task_get', { taskId: ticket.id }))),
      expected: answer => typeof answer.payload?.documentsNotRead === 'string' && answer.payload?.documents === undefined },
    { name: 'without documents_read: a document read is refused, naming the scope',
      answers: await Promise.all(withoutDocuments.map(mcp => read(mcp, 'nessie_doc_get', { pageId: page }))),
      expected: answer => answer.isError === true && answer.payload?.scope === 'documents_read' },
    { name: 'without the Projects section: a ticket read is refused',
      answers: await Promise.all(withoutSection.map(mcp => mcp.call('nessie_task_get', { taskId: ticket.id }))),
      expected: answer => answer.isError === true && answer.payload?.code === 'TEAM_SECTION_DENIED' },
  ]
  return { allow, checks: rows.map(row => ({
    name: row.name,
    identical: rows.length && row.answers.every(answer => answer.text === row.answers[0].text),
    asExpected: row.answers.every(row.expected),
    answer: row.answers[0].payload,
  })) }
}

/** SK-H3: the person's step. `reset` puts the fixture back between arms. */
const handoverChecks = async ({ forProfile, fixture, reset }) => {
  const link = (mcp, pair) => mcp.call('nessie_tool_run_write',
    { name: 'nessie_task_document_link_add', arguments: { taskId: pair.taskId, pageId: pair.pageId } })
  const deny = fixture.handover.deny[0]
  const allow = fixture.handover.allow[0]
  const rows = []
  for (const arm of ['a1', 'a2', 'a3']) {
    await reset()
    const mcp = forProfile('full', arm)
    const refused = await link(mcp, deny)
    const afterDeny = (await read(mcp, 'nessie_task_get', { taskId: deny.taskId })).payload?.documents ?? []
    const linked = await link(mcp, allow)
    const afterAllow = (await read(mcp, 'nessie_task_get', { taskId: allow.taskId })).payload?.documents ?? []
    rows.push({ arm, refused: refused.payload, linked: linked.payload,
      noEffect: !afterDeny.some(document => document.id === deny.pageId),
      effect: afterAllow.some(document => document.id === allow.pageId) })
  }
  await reset()
  const same = (pick) => rows.every(row => JSON.stringify(pick(row)) === JSON.stringify(pick(rows[0])))
  return {
    checks: [
      { name: 'a page the project cannot read answers copy_required with the person’s step',
        ok: rows.every(row => row.refused?.status === 'copy_required' && row.refused?.linked === false
          && typeof row.refused?.personStep === 'string') && same(row => row.refused) },
      { name: 'and nothing is linked', ok: rows.every(row => row.noEffect) },
      { name: 'a page the project reads is linked', ok: rows.every(row => row.linked?.status === 'linked'
        && row.linked?.linked === true) && same(row => row.linked) },
      { name: 'and the ticket then lists it', ok: rows.every(row => row.effect) },
    ],
    answers: { copyRequired: rows[0].refused, linked: rows[0].linked },
  }
}

export const wireChecks = async ({ forProfile, forArm, fixture, reset, expectSwitch = 'on' }) => {
  const arms = await armChecks(forArm)
  const header = { switchedOn: arms.switchedOn, headerIgnored: arms.headerIgnored, skillLengths: arms.lengths,
    toolNames: arms.tools }
  if (expectSwitch === 'off') {
    // A deployment's own behaviour, on the wire: the header is not looked at.
    const ok = !arms.switchedOn && arms.headerIgnored
    return { ...header, scopeIdentical: null, personStepIdentical: null, allPassed: ok,
      checks: [{ name: 'without the switch, every arm a request asks for gets the real skill', ok }] }
  }
  if (!arms.switchedOn) {
    return { ...header, scopeIdentical: false, personStepIdentical: false, allPassed: false,
      checks: [{ name: 'the stack was not started with NESSIE_MCP_SKILL_EVAL=1, so it serves no arms', ok: false }] }
  }
  const scope = await scopeChecks({ forProfile, fixture })
  const handover = await handoverChecks({ forProfile, fixture, reset })
  const checks = [
    ...arms.checks.map(([name, ok]) => ({ name, ok })),
    ...scope.checks.map(check => ({ name: `SK-H2: ${check.name}`, ok: check.identical && check.asExpected })),
    { name: 'SK-H2: the same reads succeed for Ben with the scope and the section', ok: scope.allow },
    ...handover.checks.map(check => ({ name: `SK-H3: ${check.name}`, ok: check.ok })),
  ]
  return {
    ...header,
    scope: scope.checks, scopeAllow: scope.allow, handover: handover.checks, handoverAnswers: handover.answers,
    scopeIdentical: scope.checks.every(check => check.identical && check.asExpected) && scope.allow,
    personStepIdentical: handover.checks.every(check => check.ok),
    allPassed: checks.every(check => check.ok), checks,
  }
}
