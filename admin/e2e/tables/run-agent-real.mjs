#!/usr/bin/env node
// An agent with the table tools against a real model, through this checkout's
// own API and embedded worker: the Personal Assistant creates a table, adds
// rows and counts them; a person asks the table a question in their own words
// and runs the draft; then the agent exports the table and deletes it. Local
// only, never in CI (docs/testing/focused-gates/tables.md → "Real model").
//
//   DATABASE_URL=<throwaway migrated database>
//   TABLES_MODEL_BASE_URL=<OpenAI-compatible /v1 URL> TABLES_MODEL=<model name>
//   node admin/e2e/tables/run-agent-real.mjs
//
// The model's words are its own: the run checks what the tools did (the tool
// calls and the table's rows), not what the reply says. It writes the runs'
// tool calls and the databases it made to `<TABLES_SHOTS_DIR>/agent-real.json`.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { PrismaClient } from '@prisma/client'

import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call } from '../spreadsheets/lib/seed.mjs'

const output = resolve(process.env.TABLES_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/tables'))
const TURN_TIMEOUT_MS = Number(process.env.TABLES_TURN_TIMEOUT_MS ?? 15 * 60_000)
const TERMINAL = new Set(['completed', 'failed', 'cancelled'])

const FIRST = 'Please make a table for me called "Harbour stalls", one row per market stall, with the columns '
  + 'Stall (text), Pitch (whole number) and Paid (yes/no). Add these five stalls: Kettle Corn, pitch 4, paid; '
  + 'Oyster Bar, pitch 7, not paid; Rope Works, pitch 2, paid; Bun Cart, pitch 9, not paid; Lantern Maker, '
  + 'pitch 5, paid. Then ask the table how many stalls have paid and tell me the number.'
const SECOND = 'Thanks. Now export the Harbour stalls table as a CSV file, and once that is done delete the table.'
const QUESTION = 'Which stalls have not paid yet?'

const post = async (path, token, body) => {
  // The draft spends the team's model for the person, so it comes from the admin's origin, as a browser's does.
  const response = await fetch(`${API_URL}${path}`, { method: 'POST', body: JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: ADMIN_URL } })
  const text = await response.text()
  if (!response.ok) throw new Error(`POST ${path} → ${response.status} ${text.slice(0, 400)}`)
  return JSON.parse(text).data
}

/** Send one message to the assistant and wait for every run it started to settle; answer the runs and their tools. */
const turn = async (prisma, { agentId, threadId, token }, content) => {
  const since = new Date()
  await call(`/api/v1/messaging/threads/${threadId}/messages`, { method: 'POST', token, body: { content } })
  const deadline = Date.now() + TURN_TIMEOUT_MS
  for (;;) {
    const runs = await prisma.run.findMany({ where: { agentId, createdAt: { gte: since } },
      select: { id: true, status: true }, orderBy: { createdAt: 'asc' } })
    if (runs.length > 0 && runs.every((run) => TERMINAL.has(run.status))) {
      const tools = await prisma.toolCall.findMany({ where: { runId: { in: runs.map((run) => run.id) } },
        select: { toolName: true, success: true, inputSummary: true }, orderBy: { startedAt: 'asc' } })
      const messages = await call(`/api/v1/messaging/threads/${threadId}/messages`, { token })
      const list = Array.isArray(messages) ? messages : messages?.messages ?? []
      const reply = list.filter((message) => message.authorType === 'agent' || message.agentId)
        .map((message) => message.content).filter(Boolean).at(-1) ?? ''
      return { runs, tools, reply }
    }
    if (Date.now() > deadline) {
      throw new Error(`the turn did not finish in ${TURN_TIMEOUT_MS} ms: ${JSON.stringify(runs)}`)
    }
    await new Promise((settle) => setTimeout(settle, 3_000))
  }
}

const main = async () => {
  if (!databaseUrl()) throw new Error('run-agent-real needs DATABASE_URL: a fresh migrated database it may own')
  if (!process.env.TABLES_MODEL_BASE_URL || !process.env.TABLES_MODEL) {
    throw new Error('run-agent-real needs TABLES_MODEL_BASE_URL and TABLES_MODEL: a real OpenAI-compatible model')
  }
  await mkdir(output, { recursive: true })
  process.env.NESSIE_MODEL_BASE_URL = process.env.TABLES_MODEL_BASE_URL
  process.env.NESSIE_MODEL_NAME = process.env.TABLES_MODEL
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
  const evidence = { model: process.env.TABLES_MODEL, turns: [], ask: null, checks: [] }
  let api = null
  try {
    api = await startApi({ reuseExisting: false })
    const bootstrapToken = readBootstrapToken(api)
    if (!bootstrapToken) throw new Error('the database already has a person: run against a fresh migrated database')
    const { token } = await call('/api/auth/bootstrap', { method: 'POST', body: { bootstrapToken,
      displayName: 'Asha Vellacott', email: 'tables-agent-real@example.test', password: 'tables-agent-password' } })
    // Local mode draws no portrait (that needs a Ledger image model), and bootstrap says so after it has made
    // the assistant, its conversation and thread; read them as the admin does on its next visit.
    await call('/api/v1/messaging/personal-assistant/bootstrap', { method: 'POST', token, body: {} }).catch((error) => {
      if (!String(error.message).includes('AGENT_AVATAR_GENERATION_UNAVAILABLE')) throw error
    })
    const assistant = await call('/api/v1/messaging/personal-assistant', { token })
    const session = { agentId: assistant.agent.id, threadId: assistant.thread.id, token }
    // Local mode's team id is fixed, so an earlier run's team database would be adopted with its tables.
    assert.equal((await call('/api/v1/tables', { token })).database, 'none',
      'no team database yet: drop the one an earlier run left (agent-real.json names it)')

    const first = await turn(prisma, session, FIRST)
    evidence.turns.push(first)
    const listed = await call('/api/v1/tables', { token })
    const table = listed.tables.find((entry) => /harbour/i.test(entry.name))
    assert.ok(table, 'the agent made the table')
    assert.equal(table.rowCount, 5, 'the agent added the five stalls')
    assert.ok(first.tools.some((tool) => tool.toolName === 'table_query' && tool.success), 'it asked the table')
    evidence.checks.push('table made with 5 rows; table_query answered')

    // A person's Ask a question, drafted by the same model and run as drafted.
    const draft = await post(`/api/v1/tables/${table.id}/query-draft`, token, { text: QUESTION })
    evidence.ask = { draft }
    assert.equal(draft.state, 'drafted', `the model drafted a query: ${JSON.stringify(draft)}`)
    const result = await post(`/api/v1/tables/${table.id}/query`, token, draft.query)
    evidence.ask.result = result
    const names = JSON.stringify(result)
    assert.ok(names.includes('Oyster Bar') && names.includes('Bun Cart') && !names.includes('Kettle Corn'),
      'the drafted query finds the two stalls that have not paid')
    evidence.checks.push('Ask a question drafted and ran: the two unpaid stalls')

    const second = await turn(prisma, session, SECOND)
    evidence.turns.push(second)
    assert.ok(second.tools.some((tool) => tool.toolName === 'table_export' && tool.success), 'it exported the table')
    assert.ok(second.tools.some((tool) => tool.toolName === 'table_alter' && tool.success
      && tool.inputSummary.includes('delete_table')), 'it deleted the table')
    const after = await call('/api/v1/tables', { token })
    assert.equal(after.tables.some((entry) => entry.id === table.id), false, 'the table is no longer listed')
    const bin = await call('/api/v1/tables/bin', { token })
    assert.ok(JSON.stringify(bin).includes(table.id), 'the deleted table waits in Recently deleted')
    evidence.checks.push('exported; deleted into Recently deleted')
  } catch (error) {
    evidence.error = String(error?.message ?? error)
    process.exitCode = 1
  } finally {
    evidence.created = await prisma.teamDatabase.findMany({ select: { databaseName: true, roleName: true } })
      .catch((error) => String(error))
    evidence.main = new URL(databaseUrl()).pathname.slice(1)
    await writeFile(resolve(output, 'agent-real.json'), JSON.stringify(evidence, null, 2))
    console.log(JSON.stringify({ checks: evidence.checks, error: evidence.error, created: evidence.created }, null, 2))
    await prisma.$disconnect()
    await stopProcess(api)
  }
}

await main()
