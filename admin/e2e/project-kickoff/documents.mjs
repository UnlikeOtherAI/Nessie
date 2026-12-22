// The end of the project interview through the real stack: the lead agent finds
// the new project's Docs, writes the three documents, and the offer goes from
// Overview (docs/standards/project-kickoff.md). The model is scripted.
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   node admin/e2e/project-kickoff/documents.mjs
import assert from 'node:assert/strict'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { PrismaClient } from '@prisma/client'
import { isolateEnvironment, startSupportStack, waitFor } from '../nessie-support/stack.mjs'
import { startInterview } from './interview.mjs'

isolateEnvironment()
const prisma = new PrismaClient()

// Marks that JSON escapes and people use: what is saved must be exactly this.
const DOCUMENTS = {
  'project-brief': '# Print portal\n\nA “portal” for Jana’s shops & their <customers>.\n\n## Who it is for\n\nDruckereien in Köln.\n',
  decisions: '# Decisions\n\n| Date | Decision |\n| --- | --- |\n| 2026-12-22 | Web first |\n',
  architecture: '# Architecture\n\n```mermaid\nflowchart LR\n  web --> api\n  api --> db[(Postgres)]\n```\n',
}

let step = 0
const compose = (spaceId, title, field = 'markdown') => ({ toolName: 'kb_document_compose', toolCallId: `write-${title}-${field}`,
  arguments: { spaceId, title, [field]: DOCUMENTS[title] } })
/** The space the agent was shown as this conversation's project: never handed over by the driver. */
const projectSpaceIn = (messages) => {
  const listed = messages.map(({ content }) => /spaceId=([\da-f-]{36}), visibility=project[^\n]*this conversation’s project/
    .exec(content ?? '')?.[1]).find(Boolean)
  assert.ok(listed, 'kb_list does not show the project’s Docs')
  return listed
}
const STEPS = [
  () => ({ toolCalls: [{ toolName: 'tool_catalog', toolCallId: 'load',
    arguments: { action: 'load', operationIds: ['kb_list', 'kb_document_compose'] } }] }),
  () => ({ toolCalls: [{ toolName: 'kb_list', toolCallId: 'list', arguments: {} }] }),
  // What a real model did: all three at once, with the text under a name it guessed.
  (messages) => ({ toolCalls: Object.keys(DOCUMENTS).map((title) => compose(projectSpaceIn(messages), title, 'content')) }),
  (messages) => ({ toolCalls: [compose(projectSpaceIn(messages), 'project-brief')] }),
  // Two in one turn, the way a model finishes a list.
  (messages) => ({ toolCalls: ['decisions', 'architecture'].map((title) => compose(projectSpaceIn(messages), title)) }),
  () => ({ text: 'The three documents are drafts in this project’s Docs.' }),
]

let stack, model
try {
  model = await createMockLlmServer({
    scenario: parseScenario({ name: 'kickoff-utilities', turns: [{ text: '{}' }], utility: { text: '{}' } }),
    mainScenarioResolver({ isMain, messages }) {
      if (!isMain) return undefined
      const turn = STEPS[Math.min(step, STEPS.length - 1)](messages)
      step += 1
      const before = messages.filter(({ role }) => role === 'assistant').length
      return parseScenario({ name: `kickoff-${step}`, turns: [...Array(before).fill({ text: '' }), turn] })
    },
  })
  stack = await startSupportStack(prisma, { NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_EMBEDDING_BASE_URL: model.url + '/v1' })
  const interview = await startInterview(prisma, stack.seed)
  await waitFor('the interview to end', () => interview.finishedRuns(), 180_000)

  const calls = await interview.toolCalls()
  for (const call of calls) console.log(`${call.success === false ? 'REFUSED' : 'ok'} ${call.toolName}: ${call.outputPreview?.slice(0, 300)}`)
  assert.deepEqual(calls.map(({ success }) => success !== false), [true, true, false, false, false, true, true, true],
    'three wrong calls in one batch must cost one more turn, not the documents')

  const documents = await interview.documents()
  assert.deepEqual(documents.map(({ title }) => title).sort(), Object.keys(DOCUMENTS).map((title) => `${title}.md`).sort())
  for (const { body, space, title } of documents) {
    assert.deepEqual(space, { ownerAgentId: null, visibility: 'project' }, `${title} is not in the project’s own Docs`)
    assert.equal(body, DOCUMENTS[title.replace(/\.md$/, '')])
  }
  assert.equal(await interview.readKickoff(), null, 'the offer stays although the brief exists')
  console.log('PROJECT INTERVIEW DOCUMENTS OK')
} finally {
  await stack?.stop()
  await model?.close()
  await prisma.$disconnect()
}
