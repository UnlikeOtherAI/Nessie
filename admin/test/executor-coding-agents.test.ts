import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ExecutorCodingSessionsFacts, ExecutorDescriptorReviewResponse } from '@nessie/schemas'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { describeExecutorCodingAgents } from '../src/components/features/executors/ExecutorCodingAgents.js'
import { ExecutorReviewedPolicy } from '../src/components/features/executors/ExecutorReviewedPolicy.js'

/**
 * A reviewer approving a revision that offers the coding bridge reads what the
 * coding agents on that machine may do — from the power facts the signed
 * descriptor carries, and nothing else — next to the confirm control.
 */

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

const facts: ExecutorCodingSessionsFacts = {
  agents: ['claude'],
  allowedToolCount: 3,
  configDigest: `sha256:1a2b3c4d5e6f${'0'.repeat(52)}`,
  environmentNames: [],
  permissionMode: { claude: 'acceptEdits' },
  rootNames: ['nessie'],
  serverName: 'coding-sessions',
}

const revision = (codingSessions?: ExecutorCodingSessionsFacts): ExecutorDescriptorReviewResponse => ({
  ...(codingSessions ? { codingSessions } : {}),
  localPolicyDigest: `sha256:${'b'.repeat(64)}`,
  mcpServers: codingSessions ? ['coding-sessions', 'kelpie'] : ['kelpie'],
  operationKeys: ['mcp.tools', 'mcp.call'],
  profiles: ['workspace_sandbox'],
  reviewStatus: 'pending_review',
  revision: 7,
} as ExecutorDescriptorReviewResponse)

const renderReview = (descriptorRevision: ExecutorDescriptorReviewResponse): string => renderToStaticMarkup(
  createElement(ExecutorReviewedPolicy, {
    change: { kind: 'descriptor_review', revision: 7 },
    descriptorRevisions: [descriptorRevision],
  }),
)

const text = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, '\'')

test('the reviewed policy names the coding agents, their stance and their folders', () => {
  const shown = text(renderReview(revision(facts)))
  assert.match(shown, /Coding agents on this computer: Claude Code \(accept edits, 3 pre-allowed commands\) in nessie/)
  assert.match(
    shown,
    /They work as this computer’s user, with its files and logins\. Configuration sha256:1a2b3c4d5e6f/,
  )
  assert.doesNotMatch(shown, /Given the variables/, 'no environment line when the configuration names none')
})

test('a terminal is stated on its own: any permitted program in any folder, or an older machine\'s one program', () => {
  const terminal: ExecutorCodingSessionsFacts = {
    ...facts, agents: ['claude', 'terminal'], permissionMode: { claude: 'acceptEdits', terminal: 'hostUser' },
    maxBudgetUsd: { claude: null, terminal: null }, terminalCommands: 'commandRules',
  }
  assert.equal(
    describeExecutorCodingAgents(terminal),
    'Claude Code (accept edits, 3 pre-allowed commands) in nessie; '
    + 'Terminal (any program this computer’s command rules permit, in any folder, with full host user authority)',
  )
  assert.equal(
    describeExecutorCodingAgents({
      ...facts, agents: ['terminal'], permissionMode: { terminal: 'hostUser' }, rootNames: [], existingSessions: true,
    }),
    'Terminal (one program configured on the computer, with full host user authority)',
  )
})

test('permission and tool facts reach the sentence', () => {
  assert.equal(
    describeExecutorCodingAgents({
      ...facts,
      agents: ['claude', 'codex'],
      allowedToolCount: 1,
      permissionMode: { claude: 'default', codex: 'bypassApprovalsAndSandbox' },
      rootNames: ['nessie', 'web', 'docs'],
    }),
    'Claude Code (its own settings on the computer, 1 pre-allowed command) and Codex (no approvals and no sandbox) '
    + 'in nessie, web and docs',
  )
  assert.equal(
    describeExecutorCodingAgents({
      ...facts, agents: ['codex'], allowedToolCount: 0, permissionMode: { codex: 'sandbox:workspace-write' },
    }),
    'Codex (sandbox workspace-write) in nessie',
    'Codex has no pre-allowed commands to count',
  )
  const shown = text(renderReview(revision({ ...facts, environmentNames: ['ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR'] })))
  assert.match(shown, /Given the variables ANTHROPIC_BASE_URL and CLAUDE_CONFIG_DIR\./)
})

test('external provider USD turn budget stays private while live-session quota remains visible', () => {
  const stated = { ...facts, maxBudgetUsd: { claude: 5 }, maxLiveSessionsPerOwner: 3 }
  const shown = text(renderReview(revision(stated)))
  assert.doesNotMatch(text(renderReview(revision({ ...stated, maxLiveSessionsPerOwner: null }))), /up to null sessions/)
  assert.match(shown, /Claude Code \(accept edits, 3 pre-allowed commands\) in nessie/)
  assert.doesNotMatch(shown, /\$5|USD|spending limit/)
  assert.match(shown, /Each agent may keep up to 3 sessions open at once for the person it works for\./)
  assert.equal(
    describeExecutorCodingAgents({
      ...facts,
      agents: ['claude', 'codex'],
      maxBudgetUsd: { claude: 2.5, codex: null },
      permissionMode: { claude: 'acceptEdits', codex: 'fullAuto' },
    }),
    'Claude Code (accept edits, 3 pre-allowed commands) and Codex (full auto) in nessie',
  )
  assert.match(
    text(renderReview(revision({ ...stated, maxBudgetUsd: { claude: null }, maxLiveSessionsPerOwner: 1 }))),
    /3 pre-allowed commands\).*Each agent may keep one session open at once/,
  )
  // An older daemon's descriptor states neither: that is a machine that has not said, never one without limits.
  const older = text(renderReview(revision(facts)))
  assert.doesNotMatch(older, /spending limit|a turn\)|sessions? open at once/)
})

test('whether work reaches a merge reads in plain words, and nothing when the machine never said', () => {
  const all = ['git push', 'gh pr create', 'gh pr checks', 'gh pr merge'] as const
  assert.match(text(renderReview(revision({ ...facts, mergeCommands: [...all] }))),
    /Claude Code may push, open, watch and merge pull requests without asking./)
  assert.match(text(renderReview(revision({ ...facts, mergeCommands: ['git push', 'gh pr create'] }))),
    /Claude Code must ask before gh pr checks and gh pr merge, so work here stops at an open pull request./)
  assert.doesNotMatch(text(renderReview(revision(facts))), /pull request/)
})

test('a revision that does not offer the bridge says nothing about coding agents', () => {
  assert.doesNotMatch(text(renderReview(revision())), /Coding agents/)
})
