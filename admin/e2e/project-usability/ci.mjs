#!/usr/bin/env node
// CI owns the product processes around these usability browser runs. Their
// ordinary runners deliberately adopt an existing local loop and never stop
// it, which is right for development but would leave CI's fixed ports occupied
// for the connected-mail suite that follows.

import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))

const runBrowserSuite = async (path, label) => {
  console.log(`${label} e2e: starting`)
  const child = spawn(process.execPath, [path], {
    env: process.env,
    stdio: 'inherit',
  })
  const result = await new Promise((done, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => done({ code, signal }))
  })
  if (result.code === 0) {
    console.log(`${label} e2e: passed`)
    return
  }
  throw new Error(
    result.signal
      ? `${label} runner stopped by ${result.signal}`
      : `${label} runner exited ${result.code ?? 'without a status'}`,
  )
}

const main = async () => {
  if (!databaseUrl()) throw new Error('project-usability CI requires DATABASE_URL')

  let api = null
  let admin = null
  try {
    api = await startApi()
    admin = await startAdmin()
    await runBrowserSuite(resolve(here, '../browser-cloud/run.mjs'), 'browser-cloud')
    await runBrowserSuite(resolve(here, '../app-connect-scope/run.mjs'), 'app-connect-scope')
    // The pure-fixture suites: each drives a real admin component or
    // derivation over stubbed data, so they need the admin and nothing behind
    // it.
    await runBrowserSuite(resolve(here, '../agent-proposal-card/run.mjs'), 'agent-proposal-card')
    await runBrowserSuite(resolve(here, '../channel-agent-controls/run.mjs'), 'channel-agent-controls')
    await runBrowserSuite(resolve(here, '../executor-local-mcp/run.mjs'), 'executor-local-mcp')
    await runBrowserSuite(
      resolve(here, '../visibility-affordances/run.mjs'),
      'visibility-affordances',
    )
    await runBrowserSuite(resolve(here, '../task-dialog/run.mjs'), 'task-dialog')
    await runBrowserSuite(resolve(here, '../board-list/run.mjs'), 'board-list')
    await runBrowserSuite(resolve(here, '../overlay-layer/run.mjs'), 'overlay-layer')
    await runBrowserSuite(resolve(here, '../agent-triggers/run.mjs'), 'agent-triggers')
    await runBrowserSuite(resolve(here, '../research-brief/run.mjs'), 'research-brief')
    // This is a stateful, provider-boundary fixture: it proves the member
    // management screen never sends an email or touches UOA while running CI.
    await runBrowserSuite(resolve(here, '../member-management/run.mjs'), 'member-management')
    await runBrowserSuite(resolve(here, 'project-team-channel.mjs'), 'project-team-channel')
    await runBrowserSuite(resolve(here, 'run.mjs'), 'project-usability')
    await runBrowserSuite(resolve(here, 'epics.mjs'), 'epics')
    await runBrowserSuite(resolve(here, '../ticket-search/run.mjs'), 'ticket-search')
    await runBrowserSuite(resolve(here, '../connected-board-sources/run.mjs'), 'connected-board-sources')
  } finally {
    await stopProcess(admin)
    await stopProcess(api)
  }
}

await main()
