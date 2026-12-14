import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { Skeleton, SkeletonBlock } from '../src/components/primitives/Skeleton.js'

// Step 10 of docs/done/2026-09-01-navigation-motion-system.md (§4.10),
// docs/navigation/overview.md §"Arriving with content".

// The production Vite transform injects the JSX runtime; node's tsx loader uses
// the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))

test('every page-type variant renders a shell', () => {
  for (const variant of ['board', 'detail', 'feed', 'list'] as const) {
    const markup = renderToStaticMarkup(createElement(Skeleton, { variant }))
    assert.match(markup, new RegExp(`data-skeleton="${variant}"`), variant)
    assert.match(markup, /animate-pulse/, `${variant} shimmers`)
    // A placeholder has nothing to read out; it announces busy and no content.
    assert.match(markup, /aria-busy="true"/, variant)
    assert.doesNotMatch(markup, /[A-Za-z]{3,}<\/(?:div|span)>/, `${variant} carries no text`)
  }
})

test('count decides the number of rows, and detail ignores it', () => {
  const rows = (markup: string) => (markup.match(/rounded-full/g) ?? []).length
  assert.equal(rows(renderToStaticMarkup(createElement(Skeleton, { count: 2, variant: 'list' }))), 2)
  assert.equal(rows(renderToStaticMarkup(createElement(Skeleton, { count: 5, variant: 'list' }))), 5)
  assert.equal(
    renderToStaticMarkup(createElement(Skeleton, { count: 9, variant: 'detail' })),
    renderToStaticMarkup(createElement(Skeleton, { variant: 'detail' })),
  )
})

test('SkeletonBlock is one shimmering rectangle the caller sizes', () => {
  const markup = renderToStaticMarkup(
    createElement(SkeletonBlock, { className: 'h-32 rounded-lg' }),
  )
  assert.match(markup, /animate-pulse/)
  assert.match(markup, /h-32 rounded-lg/)
  assert.match(markup, /aria-hidden="true"/)
})

// One skeleton, one token. Before this, three unrelated systems answered "still
// loading" on two different greys — `--overlay` in the agents table and the
// project sections, `--overlay-weak` in the app cards, a bare `--panel`
// rectangle on a dashboard tile — so the same fact looked different depending
// on which screen you landed on.
const PULSE_ALLOWLIST = [
  // Running steps, active connections and a composing agent are live status.
  'admin/src/components/features/workflow-designer/WorkflowCanvasNode.tsx',
  'admin/src/components/features/apps/ConnectProgress.tsx',
  'admin/src/components/shared/SiteAgentChat.tsx',
]

test('no file outside Skeleton.tsx declares shimmer markup of its own', () => {
  const tracked = execFileSync('git', ['ls-files', 'admin/src/*'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const violations: string[] = []
  for (const file of tracked) {
    if (file === 'admin/src/components/primitives/Skeleton.tsx') continue
    if (PULSE_ALLOWLIST.includes(file)) continue
    if (!/\.tsx?$/.test(file)) continue
    if (readFileSync(`${repoRoot}/${file}`, 'utf8').includes('animate-pulse')) {
      violations.push(file)
    }
  }

  assert.deepEqual(
    violations,
    [],
    'A loading placeholder is <Skeleton variant=…> or <SkeletonBlock> — see '
      + 'docs/navigation/overview.md §"Arriving with content".',
  )
})

// A sibling swap (channel A → B, page A → B) keeps the previous entity on
// screen until the new one arrives rather than flashing empty. The obligation
// sits on the query: a facade read that waits for an id, or is keyed by one,
// is a screen's content and must say so.
const KEEP_PREVIOUS_EXEMPT = [
  // `useSessionMe` is gated on the session existing, not on a screen's entity
  // id: there is no sibling swap to bridge, and it seeds itself from the `me`
  // the session provider already holds, so it can never paint empty.
  'src/facades/auth/hooks.ts',
  // The article list is global, but its unread count and mute setting belong
  // to one account. Replaying the preceding account's query during sign-in
  // would show that account's private notification state.
  'src/facades/announcements/hooks.ts',
  // Billing is scoped per UOA org/team and must never reuse another team's
  // projection across an active-team switch (see facades/billing/keys.ts).
  'src/facades/billing/hooks.ts',
  // A connected mailbox can change account, provider and entitlement in one
  // navigation. Its former list, thread or draft is private provider content,
  // so it must never paint while the next identity is resolving.
  'src/facades/gmail/hooks.ts',
  'src/facades/mail/hooks.ts',
  // Comms detail, permissions, assignees and grants are entitled per
  // conversation or endpoint. CRM records and links are live-provider reads.
  // Replaying the previous identity could disclose customer content or offer
  // an action before the destination's own entitlement read has completed.
  'src/facades/comms/hooks.ts',
  'src/facades/comms/management.ts',
  // A channel's agents are its managers' read, and a connect attempt is its
  // starter's alone: replaying another channel's roster or another attempt's
  // Pages would show accounts and agents before this one's entitlement read.
  'src/facades/comms/agents.ts',
  'src/facades/comms/meta.ts',
  'src/facades/comms-crm/hooks.ts',
  // Reply spaces are entitlement-scoped to one team. Replaying a prior team's
  // Knowledge space names after a team switch would disclose private content.
  'src/facades/comms-saved-replies/hooks.ts',
  // Watchers are recipients of external-board events. Replaying a prior
  // board's recipients while another board is loading would disclose who is
  // notified, so the board boundary intentionally renders empty first.
  'src/facades/boards/hooks.ts',
  // Presented tickets and their Checklist instructions/results belong to one
  // ticket's entitlement. Replaying them while another ticket resolves would
  // disclose private work under the wrong ticket identity.
  'src/facades/tasks/hooks.ts',
  'src/facades/tasks/checklists.ts',
  // Task sets and item results carry the source's private disclosure basis.
  'src/facades/task-sets/hooks.ts',
  // A spreadsheet's bootstrap is the bytes a workbook is BUILT from, and its
  // filter model decides which rows are hidden and where the funnel buttons
  // sit. Replaying either from the previously open page would construct the
  // wrong workbook, or draw another sheet's filters over this one -- neither is
  // a stale list a reader can discount, it is the document itself being wrong.
  'src/facades/knowledge/spreadsheet-hooks.ts',
  // Project membership is an entitlement decision. Replaying the preceding
  // project's roles could briefly grant board or sprint controls in the next
  // project, so the new project's decision deliberately loads closed first.
  'src/facades/projects/hooks.ts',
  // A ticket's work chip names the agent, its state and a door into its work
  // thread, and a thread's gate decides whether its composer is offered.
  // Replaying the previous ticket's chip would show another ticket's work and
  // thread link; replaying another thread's gate could offer a composer the
  // new thread refuses. The board's badges keep their previous data: they are
  // matched to columns and cards by id, so a stale answer paints nothing wrong.
  'src/facades/ticket-work/hooks.ts',
  // A DeepWater research is read per viewer, and a brief can be private to its
  // requester. Replaying one run's view or brief under another run's id would
  // offer that run's actions and artifacts — or its private brief — as this
  // one's, so a card or dialog shows its skeleton until its own run arrives.
  'src/facades/deep-water/hooks.ts',
  // Specialist graphs and enlistable candidates are viewer-authorized private
  // projections. A prior root/revision/job must not supply names or edit
  // controls while the new graph's disclosure and ownership are resolving.
  'src/facades/specialist-teams/hooks.ts',
  // Each exchange has its own correspondent and source disclosure boundary.
  // A previous exchange must not paint under a new or denied exchange id.
  'src/facades/agents/communications.ts',
  // A contact's page, its conversation's customer panel and the merge review
  // each act on the contact they show: a merge posts that contact's id and
  // revision. Replaying the previous contact under a new id would offer another
  // person's identities, record and merge as this one's, so a contact shows its
  // skeleton until its own read arrives. Its lists and counts keep their
  // previous data.
  'src/facades/comms-contacts/hooks.ts',
  // Phone numbers are bought, paid for and assigned per team and per number.
  // Prepaid status is UOA's current answer, inventory and a country's
  // requirements decide what a purchase offers, and a number's agent
  // candidates are its managers' read. Replaying the previous team's, number's
  // or country's answer would offer a purchase, a balance or an assignment
  // against the wrong one.
  'src/facades/sms/hooks.ts',
  'src/facades/sms/prepaid.ts',
]

// These keys identify a disclosure or action boundary. Keep the exception
// scoped to the query so sibling reads in the same facade still get checked.
const READS_REQUIRING_CURRENT_ID = new Set([
  // Approvals, enrollment and recovery belong to the requested credential or computer.
  'agentKeys.telephoneVoiceChoice',
  'authKeys.teamArchiveAccess',
  'executorKeys.detail',
  'executorKeys.executionIssuer',
  // Invoices and permission answers must match the account that owns them.
  'billingKeys.access',
  'billingKeys.cycle',
  'billingKeys.invoice',
  // An agent or embed must use its own installed skills and host configuration.
  'agentKeys.skills',
  'agentKeys.skillCategories',
  'agentKeys.skillDocument',
  'siteAgentKeys.embed',
  'siteAgentKeys.hostIdentity',
  // The new run, calendar, conversation or call must have its own authorized read.
  'runKeys.startedBy',
  'teamCalendarKeys.directory',
  'threadKeys.unreadMessagesInChannel',
  'usageKeys.runTiming',
  'voiceKeys.telephoneCallHistory',
])

test('every per-id facade query keeps its previous data', () => {
  const files = execFileSync('git', ['ls-files', 'admin/src/facades/*'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /\.tsx?$/.test(line))

  const violations: string[] = []
  for (const file of files) {
    if (KEEP_PREVIOUS_EXEMPT.includes(file.replace('admin/', ''))) continue
    const source = readFileSync(`${repoRoot}/${file}`, 'utf8')
    for (const match of source.matchAll(/\buseQuery\s*(?:<[^()]*?>)?\s*\(\s*\{/g)) {
      const start = match.index + match[0].length - 1
      let depth = 0
      let end = start
      for (let index = start; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1
        else if (source[index] === '}') {
          depth -= 1
          if (depth === 0) {
            end = index
            break
          }
        }
      }
      const body = source.slice(start, end + 1)
      const idKeyed = /queryKey:[^\n]*\([^)]*\w*[Ii]d\b/.test(body)
      const idGated = /enabled:[^\n]*Boolean\(/.test(body)
      if (!idKeyed && !idGated) continue
      if (body.includes('placeholderData')) continue
      if (/\bqueryFn:\s*skipToken\b/.test(body)) continue
      const readKey = /\bqueryKey:[^\n]*?\b(\w+Keys\.\w+)\(/.exec(body)?.[1]
      if (readKey && READS_REQUIRING_CURRENT_ID.has(readKey)) continue
      if (file === 'admin/src/facades/agent-access/t3-launch-grants.ts' && /\{ queryKey,/.test(body)) continue
      violations.push(`${file}:${source.slice(0, match.index).split('\n').length}`)
    }
  }

  assert.deepEqual(
    violations,
    [],
    'A useQuery keyed by, or gated on, an entity id must pass '
      + '`placeholderData: keepPreviousData` unless its documented identity '
      + 'boundary forbids replaying private data — see docs/navigation/overview.md '
      + '§"Arriving with content".',
  )
})
