// The Diagnostic Logger board, built through the same REST routes a person's
// clicks call. Nothing here writes a task, a column, a label or a type
// directly: a board seeded behind the product's back is a board that can drift
// from it, and the whole point of these pictures is that they cannot.
import { API_URL } from '../navigation/lib/config.mjs'

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 400)}`)
  const payload = text ? JSON.parse(text) : null
  return payload?.data ?? payload
}

/**
 * The project ships with four columns, one per lifecycle category. They are
 * renamed rather than replaced: adding four more would page the board, and a
 * board whose first page is empty is not a picture of anything. The categories
 * stay as they are, because `Task.status` is the lifecycle truth and a
 * column's category is what a move writes into it.
 */
const COLUMNS = [
  { category: 'todo', name: 'Backlog' },
  { category: 'in_progress', name: 'In development' },
  { category: 'review', name: 'In review' },
  { category: 'done', name: 'Merged' },
]

const LABELS = [
  { color: '#ef4444', name: 'ASIL-B' },
  { color: '#3b82f6', name: 'CAN FD' },
  { color: '#f59e0b', name: 'bootloader' },
  { color: '#22c55e', name: 'HIL' },
  { color: '#8b5cf6', name: 'spec' },
  { color: '#6b7280', name: 'supplier' },
]

const TYPES = [
  { icon: 'bug', name: 'Defect', role: 'standard' },
  { icon: 'feature', name: 'Feature', role: 'standard' },
  { icon: 'research', name: 'Investigation', role: 'standard' },
  { icon: 'risk', name: 'Safety work product', role: 'standard' },
]

/**
 * The cards. `column` is the column's name, `assignee` a key into the people
 * and agents the fixture made, and `labels`/`type` are names rather than ids
 * so the list reads as what a person would see.
 */
const TICKETS = [
  {
    column: 'In review',
    detail: 'The hand-rolled tester answered 0x27 with a stub, which reads as a supported service to the customer tester. Replace it with the service table from ISO 14229-1 §9 and answer everything outside the table with NRC 0x11.\n\nTraces to DL-REQ-014.',
    labels: ['CAN FD', 'spec'],
    points: 5,
    priority: 'high',
    title: 'DL-166 — Replace the hand-rolled UDS tester with the ISO 14229 service table',
    type: 'Feature',
    who: 'radek',
  },
  {
    column: 'In review',
    detail: 'Green on three consecutive nightly runs on hil-linux-01. Waiting on a person to release it.',
    labels: ['HIL', 'CAN FD'],
    points: 3,
    priority: 'medium',
    title: 'DL-179 — Frame loss above 80% CAN FD bus load',
    type: 'Defect',
    who: 'nina',
  },
  {
    column: 'In development',
    detail: 'Errata ER-2214, B2 silicon: the re-training write clears the lock-detect interrupt, so the handler never fires for the retry that succeeds and the driver times out on a link that is up.\n\nMeasured on bench-win-02: re-arm after the 2 ms debounce gives 40/40 thermal cycles, worst case 96 ms. Issued immediately it is 38/40.\n\nBlocked on the supplier answering whether the re-arm must follow the debounce. The safe version is in the branch meanwhile.',
    labels: ['ASIL-B', 'supplier'],
    points: 8,
    priority: 'urgent',
    title: 'DL-184 — Re-arm the GMSL2 lock interrupt after every re-training write',
    type: 'Defect',
    who: 'radek',
  },
  {
    column: 'In development',
    detail: 'Bisected to the flow-control rework in 2d9ab41: the flow-control frame goes out before the separation time has elapsed when the first frame is the full 64 bytes. Reverting costs the 18% throughput the rework bought, so fix the block counter instead.\n\nBlocks the customer drop on Friday if the drop includes flashing over CAN.',
    labels: ['CAN FD'],
    points: 3,
    priority: 'urgent',
    title: 'DL-190 — transfer-data fails with a 64-byte first frame',
    type: 'Defect',
    who: 'radek',
  },
  {
    column: 'In development',
    detail: 'The fixture reads the DTC snapshot before the logger has finished re-populating it after a power cycle, so DIAG-0x19-07 and DIAG-0x19-11 fail on the first run after a DBC bump and pass on a re-run. The firmware is not at fault.',
    labels: ['HIL'],
    points: 2,
    priority: 'medium',
    title: 'DL-188 — DTC snapshot cases flake after a DBC bump',
    type: 'Defect',
    who: 'nina',
  },
  {
    column: 'Backlog',
    detail: 'Verify the signature of a transferred image before erasing the application partition. A failed verification leaves the application intact and answers NRC 0x72.\n\nDecided in the design review on 16 October to do this in the bootloader rather than the application, accepting 9 KB of flash. Traces to DL-REQ-030, hazard H-11.',
    labels: ['ASIL-B', 'bootloader'],
    points: 8,
    priority: 'high',
    title: 'DL-192 — Verify the image signature before erasing the application partition',
    type: 'Safety work product',
    who: 'petra',
  },
  {
    column: 'Backlog',
    detail: 'Customer requirement DQ-7740 is 200 ms from power-on to a tester-present answer. Measured 142 ms worst-of-50 on bench-win-02, so the headroom is 58 ms and the deserializer work in DL-184 spends up to 96 ms of it on a hot board. Re-measure once DL-184 lands and say plainly whether the requirement still holds.',
    labels: ['CAN FD'],
    points: 3,
    priority: 'medium',
    title: 'DL-195 — Re-measure boot-to-first-frame once the deserializer fix lands',
    type: 'Investigation',
    who: 'nina',
  },
  {
    column: 'Backlog',
    detail: 'Three requirements have no test case: DL-REQ-021, DL-REQ-030 and DL-REQ-034. Write them, and say which cannot be tested on the bench as it stands.',
    labels: ['ASIL-B', 'HIL', 'spec'],
    points: 5,
    priority: 'high',
    title: 'DL-196 — Test cases for the three untraced ASIL-B requirements',
    type: 'Safety work product',
    who: 'nina',
  },
  {
    column: 'Backlog',
    detail: 'Tomáš expects the card vendor\'s endurance assumption to fail on the 2 TB variant. Measure it on a fleet logger over a service interval rather than arguing about it — the decision log records the dissent.',
    labels: ['supplier'],
    points: 5,
    priority: 'low',
    title: 'DL-191 — Measure SD endurance on the 2 TB variant across a service interval',
    type: 'Investigation',
    who: 'tomas',
  },
  {
    column: 'Backlog',
    detail: 'The DBC went to v4.2 and the RTE is still generated from v4.1. Regenerate, diff the signal set, and list every signal whose range or scaling changed.',
    labels: ['CAN FD'],
    points: 3,
    priority: 'medium',
    title: 'DL-197 — Regenerate the RTE after the DBC bump to v4.2',
    type: 'Feature',
    who: 'radek',
  },
  {
    column: 'Backlog',
    detail: 'A stalled SD write currently overruns the ring buffer and drops frames silently. It should drop frames loudly: a counter in the DTC snapshot and a diagnostic trouble code the fleet tooling can read.',
    labels: ['ASIL-B'],
    points: 5,
    priority: 'medium',
    title: 'DL-198 — Ring buffer overruns on an SD stall are silent',
    type: 'Defect',
    who: null,
  },
  {
    column: 'Merged',
    detail: 'Thermal chamber log from 15 October, 40 cycles. Written up in the bring-up notes.',
    labels: ['supplier'],
    points: 2,
    priority: 'medium',
    title: 'DL-171 — Characterise the deserializer failure in the thermal chamber',
    type: 'Investigation',
    who: 'radek',
  },
  {
    column: 'Merged',
    detail: 'ISO 15765-2 with a 64-byte first frame, both logger variants.',
    labels: ['CAN FD', 'spec'],
    points: 8,
    priority: 'high',
    title: 'DL-158 — CAN FD transport layer with a 64-byte first frame',
    type: 'Feature',
    who: 'petra',
  },
]

const CHECKLIST = {
  steps: [
    'Reproduce in the thermal chamber above 95 °C',
    'Confirm the errata applies to B2 silicon',
    'Measure re-arm after the debounce window',
    'Measure re-arm issued immediately',
    'Ask the supplier which order is required',
    'Update DL-REQ-021 in the interface specification',
  ],
  title: 'DL-184 — Re-arm the GMSL2 lock interrupt after every re-training write',
}

const COMMENTS = {
  'DL-184 — Re-arm the GMSL2 lock interrupt after every re-training write': [
    { agent: 'radek', content: 'Reproduced: 7 of 40 thermal cycles never lock, all above 95 °C junction. Every failure shows the driver timing out on a link that is already up.' },
    { agent: 'oskar', content: 'Orbisil errata ER-2214 covers it and prescribes CFG_RETRY = 3 plus a re-arm after every re-training attempt. It does not say whether the re-arm must wait for the lock-detect debounce.' },
    { agent: 'radek', content: 'Measured both on bench-win-02. After the 2 ms debounce: 40/40, worst case 96 ms. Immediately: 38/40. The debounce version is on branch dl-184-lock-rearm.' },
    { agent: 'eliska', content: 'DL-REQ-021 written into interface specification revision 12 with ER-2214 as its source, and the open question recorded under it. Revision 12 is waiting for a safety reviewer because it touches two ASIL-B requirements.' },
  ],
}

export { COMMENTS }

export const seedBoard = async ({ token, people, agents }) => {
  const projects = await request('/api/projects', { token })
  const project = projects[0]
  if (!project) throw new Error('the fixture needs the bootstrap project')
  await request(`/api/projects/${project.id}`, {
    body: { name: 'Diagnostic Logger' },
    method: 'PATCH',
    token,
  }).catch(() => {})

  const boards = await request(`/api/projects/${project.id}/boards`, { token })
  const board = boards.find((candidate) => candidate.isDefault) ?? boards[0]
  if (!board) throw new Error('the project has no board')

  const columnsByName = new Map()
  for (const wanted of COLUMNS) {
    const existing = board.columns.find((column) => column.category === wanted.category)
    if (!existing) throw new Error(`the default board has no ${wanted.category} column`)
    const renamed = existing.name === wanted.name ? existing : await request(
      `/api/projects/${project.id}/boards/${board.id}/columns/${existing.id}`,
      { body: { name: wanted.name }, method: 'PATCH', token },
    )
    columnsByName.set(wanted.name, renamed)
  }

  const labelsByName = new Map()
  for (const label of LABELS) {
    const made = await request(`/api/projects/${project.id}/boards/${board.id}/labels`, {
      body: label,
      method: 'POST',
      token,
    }).catch(async () => {
      const all = await request(`/api/projects/${project.id}/boards/${board.id}/labels`, { token })
      return (all.labels ?? all).find((candidate) => candidate.name === label.name)
    })
    if (made) labelsByName.set(label.name, made)
  }

  const typesByName = new Map()
  const typesRead = await request(`/api/projects/${project.id}/boards/${board.id}/types`, { token })
  for (const type of typesRead.types ?? typesRead) typesByName.set(type.name, type)
  for (const type of TYPES) {
    if (typesByName.has(type.name)) continue
    const made = await request(`/api/projects/${project.id}/boards/${board.id}/types`, {
      body: type,
      method: 'POST',
      token,
    })
    typesByName.set(made.name, made)
  }

  const agentByKey = new Map(agents.map((agent) => [agent.key, agent.id]))
  const made = []
  for (const ticket of TICKETS) {
    const assigneeAgentId = agentByKey.get(ticket.who)
    const assigneeUserId = assigneeAgentId ? undefined : people[ticket.who]?.id
    const task = await request('/api/tasks', {
      body: {
        ...(assigneeAgentId ? { assigneeAgentId } : {}),
        ...(assigneeUserId ? { assigneeUserId } : {}),
        boardId: board.id,
        detail: ticket.detail,
        labelIds: ticket.labels.map((name) => labelsByName.get(name)?.id).filter(Boolean),
        priority: ticket.priority,
        projectId: project.id,
        storyPoints: ticket.points,
        title: ticket.title,
        ...(typesByName.get(ticket.type) ? { typeId: typesByName.get(ticket.type).id } : {}),
      },
      method: 'POST',
      token,
    })
    const column = columnsByName.get(ticket.column)
    if (column) {
      await request(`/api/tasks/${task.id}/move`, {
        body: { columnId: column.id },
        method: 'POST',
        token,
      })
    }
    made.push({ id: task.id, title: ticket.title })
  }

  const subject = made.find((task) => task.title === CHECKLIST.title)
  if (subject) {
    // One create, with every step: the checklist route takes the whole list
    // and refuses a second create with CHECKLIST_EXISTS.
    await request(`/api/tasks/${subject.id}/checklist`, {
      body: { steps: CHECKLIST.steps.map((title) => ({ title })), title: 'Deserializer lock supervision' },
      method: 'POST',
      token,
    }).catch(() => {})
  }

  return { board, columns: [...columnsByName.values()], project, subjectTaskId: subject?.id ?? null, tasks: made }
}
