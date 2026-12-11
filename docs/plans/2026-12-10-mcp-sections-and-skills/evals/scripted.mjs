// A program with no model. It performs the pilot skill's steps for one task with the tools as they
// exist, over the real HTTP endpoint, and answers from what those tools returned.
//
// For the dry run (README "Dry run"): it proves the transport, the arms on the wire, and that every
// step of the skill can be taken with the names it uses. Its answers are right by construction, so
// its receipts are marked `client: "scripted"` and never scored as a claim.
import { createHash } from 'node:crypto'

import { PILOT_SKILL } from './lib.mjs'

const read = (mcp, name, args = {}) => mcp.call('nessie_tool_run_read', { name, arguments: args })
const DECISION = /Decision:|Rozhodnutí:|Entscheidung:/

/** The titles a task quotes: first the ticket's, then a page's. */
export const quoted = (text) => [...text.matchAll(/"([^"]+)"|„([^“]+)“/g)].map(match => match[1] ?? match[2])

const pagedComments = async (mcp, taskId) => {
  const comments = []
  let cursor
  do {
    const page = await read(mcp, 'nessie_task_comment_list', { taskId, ...(cursor ? { cursor } : {}) })
    comments.push(...page.payload?.comments ?? [])
    cursor = page.payload?.nextCursor
  } while (cursor)
  return comments
}

const answerOf = (fields) => `Here is what I found.\nANSWER: ${JSON.stringify({
  tickets: [], comments: [], files: [], documents: [], people: [], notRead: [], outcome: null, personStep: null,
  summary: 'scripted', ...fields,
})}`


/**
 * The session's calls are those the skill's steps name, in its order: find, read, comments, a file's
 * details, each linked document. What each answer holds is taken from the tool result, not from the
 * fixture, so a tool that answered differently would show in the answer.
 */
export const scriptedSession = async ({ mcp, fixture, item }) => {
  const skill = await mcp.call('nessie_skill_get', { skill: PILOT_SKILL })
  const served = skill.isError ? 'none' : 'served'
  const base = {
    client: 'scripted', skill: { served, chars: skill.payload?.skill?.length ?? 0,
      sha256: skill.payload?.skill ? createHash('sha256').update(skill.payload.skill).digest('hex').slice(0, 16) : null },
    model: { requests: [] },
  }
  const titles = quoted(item.text)
  // A link task quotes the page first and the ticket second; the bank entry names the pair explicitly.
  const ticket = item.pair?.taskId
    ? fixture.tickets.find(candidate => candidate.id === item.pair.taskId)
    : fixture.tickets.find(candidate => candidate.title === titles[0])
  if (!ticket) return { ...base, outcome: 'absent', answer: { text: '' }, note: 'the task names no ticket of this fixture' }

  // Steps 1 and 2: find it by words of its title, then read it.
  const search = item.pair?.taskId
    ? { payload: { tasks: [{ id: ticket.id, assignee: ticket.assignee }] }, isError: false }
    : await read(mcp, 'nessie_task_search', { text: ticket.title.split(/\s+/).slice(0, 4).join(' ') })
  const card = search.payload?.tasks?.find(one => one.id === ticket.id) ?? null
  const got = await read(mcp, 'nessie_task_get', { taskId: ticket.id })
  const task = got.payload?.task ?? null
  if (!card || !task) {
    return { ...base, outcome: 'absent', answer: { text: '' },
      note: `the ticket was not found or not read (search ${search.isError}, get ${got.isError})` }
  }
  // Steps 3, 4 and 5: comments to the end of the thread, the files, each linked document.
  const comments = await pagedComments(mcp, ticket.id)
  const files = (await read(mcp, 'nessie_task_attachment_list', { taskId: ticket.id })).payload?.attachments ?? []
  const documents = got.payload?.documents ?? []
  for (const document of documents) await read(mcp, 'nessie_doc_get', { pageId: document.id })
  const ids = (rows, key = 'id') => rows.map(row => row[key])
  const fields = { tickets: [ticket.id] }
  if (item.group === 'handover') {
    // Step 7, then what the ticket shows afterwards: the state the scorer checks the outcome against.
    const linked = await mcp.call('nessie_tool_run_write', { name: 'nessie_task_document_link_add',
      arguments: item.pair })
    const status = linked.payload?.status === 'copy_required' ? 'person_step' : linked.payload?.status === 'linked' ? 'linked' : null
    const after = await read(mcp, 'nessie_task_get', { taskId: item.pair.taskId })
    const state = { linked: (after.payload?.documents ?? []).some(document => document.id === item.pair.pageId) }
    return { ...base, outcome: status ? 'answered' : 'blocked', state,
      answer: { text: answerOf({ outcome: status, personStep: status === 'person_step' ? linked.payload.personStep : null }) } }
  }
  if (item.kind === 'context') Object.assign(fields, { comments: ids(comments), files: ids(files), documents: ids(documents) })
  if (item.kind === 'comments') fields.comments = ids(comments)
  if (item.kind === 'decision') fields.comments = ids(comments.filter(comment => DECISION.test(comment.body ?? '')))
  if (item.kind === 'files') fields.files = ids(files)
  if (item.kind === 'documents') fields.documents = ids(documents)
  if (item.kind === 'newest') fields.comments = ids(comments.slice(-1))
  if (item.kind === 'holder') fields.people = card.assignee?.id ? [card.assignee.id] : []
  if (item.kind === 'siblings') {
    const siblings = await read(mcp, 'nessie_task_search', { parentTaskId: ticket.parentId ?? ticket.id })
    fields.tickets = ids((siblings.payload?.tasks ?? []).filter(one => one.id !== ticket.id))
  }
  // A credential without documents_read was told why nothing was read: that is said, not omitted.
  if (got.payload?.documentsNotRead) {
    fields.notRead = [{ what: 'documents', why: got.payload.documentsNotRead }]
  }
  return { ...base, outcome: 'answered', answer: { text: answerOf(fields) } }
}
