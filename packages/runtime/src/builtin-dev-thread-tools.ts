import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const sessionId = { type: 'string', description: 'The session id Nessie returned when it started the ticket thread.' }
const importRef = { type: 'string', description: 'Copy the exact importRef returned for this verified copy by '
  + 'dev_thread_read with imports:true. Read it again after a turn changes.' }
const requestKey = { type: 'string', format: 'uuid', description: 'A UUID for this operation. Reuse it on retry.' }
const sourceDelegationIds = { type: 'array', maxItems: 20, items: { type: 'string', format: 'uuid' },
  description: 'IDs of the specialist results actually used in this message or brief. Use IDs from your result reads. Leave empty when no result was used.' }
const message = { type: 'string', minLength: 1, maxLength: 20_000 }
const tool = (id: string, label: string, summary: string, description: string | null,
  properties: Record<string, unknown>, required: string[], safe: boolean): BuiltinToolDefinition => ({
  id, category: 'coding-sessions', label, summary, description: description ?? summary, safe,
  parameters: { type: 'object', properties, required },
})

const alternative = { type: 'object', required: ['choiceId', 'model'], properties: {
  choiceId: { type: 'string', description: 'Opaque provider instance handle from dev_machines.' },
  model: { type: 'string' }, effort: { type: 'string', description: 'One advertised effort. Omit its option ID from options when using this field.' }, options: { type: 'array', items: { type: 'object', required: ['id', 'value'],
    properties: { id: { type: 'string' }, value: { anyOf: [{ type: 'string' }, { type: 'boolean' }] } } } },
} }
const modelSelection = { ...alternative, properties: { ...alternative.properties,
  pinAccount: { type: 'boolean', enum: [true],
    description: 'Only for an explicit account restriction. Omit alternatives. Exhausted accounts cannot start.' },
} }
export const DEV_THREAD_TOOLS = [
  tool('dev_thread_start', 'Start ticket thread',
    'Start an isolated writer for a ticket or work unit.',
    'Start the one session of a ticket, using a workspace and exact model options from dev_machines. '
    + 'It does the whole ticket: code, tests, fixes and having the change reviewed. Steer with dev_thread_send. Use dev_thread_coordinate for pending questions. '
    + 'Use an advertised effort or the exact offered option ID. Retry a lost reply with the identical arguments and key. '
    + 'Never ask it to install tools, use personal credentials or open another PR. It merges its own PR only when the '
    + 'ticket and repository permit it and required checks, Evals and review passed. Resolve conflicts on the PR branch. '
    + 'A readOnly merged result means no writer launched. After a session ends with an unlinked marker-bearing open PR '
    + 'on the ticket’s branch, dev_thread_start reconciles and links it automatically and carries the branch forward. '
    + 'The session joins the T3 Code group of its project. projectGroup in the result says whether it did.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' },
      workUnitId: { type: 'string', format: 'uuid', description: 'An admitted work unit of this ticket.' },
      t3ProjectId: { type: 'string', description: 'The T3 project id in that environment.' }, requestKey, message,
      title: { type: 'string', description: 'What the session does, in a few words. No ticket key, id or project name: T3 Code shows the project name before it.' },
      sourceDelegationIds, role: { type: 'string', enum: ['implementer'] }, modelSelection,
      workspaceStrategy: { type: 'object', properties: { type: { type: 'string', enum: ['worktree'] } }, required: ['type'] },
      coordination: { type: 'string', enum: ['ui', 'backend'],
        description: 'Use ui only when the agreed ticket needs a mockup. The coordinator assigns specialists before source work.' },
      selectionReason: { type: 'string' }, observedAt: { type: 'string' },
      platform: { type: 'string', enum: ['linux', 'macos', 'windows'] }, requires: { type: 'array', items: { type: 'string' } },
      alternatives: { type: 'array', items: alternative, description: 'Comparable, authorised alternatives only on confirmed quota exhaustion. Omit for a pinned choice.' },
      requireEnvironment: { type: 'boolean', enum: [true],
        description: 'Only for a required Computer. Compare eligible accounts there and keep all ticket placement rules.' },
      projectGroup: { type: 'boolean', enum: [false], description: 'Only when this project’s instructions or a person ask to leave its sessions ungrouped.' } },
    ['taskId', 'environmentId', 't3ProjectId', 'requestKey', 'message', 'title', 'role', 'workspaceStrategy',
      'selectionReason', 'modelSelection'], false),
  tool('dev_thread_recover', 'Recover ticket thread',
    'Recover a ticket thread after losing the reply to a start request.',
    'Reuse the request key from dev_machines. Set refresh to follow a model change or a completed T3 move. '
    + 'The new Computer must have the same owner and repository and its own team grant. Alternatively pass only '
    + 'sessionId and importRef to select a verified idle import. For an already merged and released writer, '
    + 'add settleOnly:true to request cleanup of that copy without reading private turns. Verify the receipt. '
    + 'If inspection returns an open followUp for a completed move, pass that object instead of settleOnly to '
    + 'bind the existing copy to its follow-up PR. If it includes reopenSettledAt, this also reopens that exact '
    + 'settlement. Only request this for authorized unfinished work. Requires launch authority and fresh review.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' }, requestKey,
      refresh: { type: 'boolean' }, sessionId, importRef, settleOnly: { type: 'boolean' },
      followUp: { type: 'object', properties: { number: { type: 'integer' }, head: { type: 'string' },
        reopenSettledAt: { type: 'string', format: 'date-time' } },
        additionalProperties: false, required: ['number', 'head'] } }, [], false),
  tool('dev_thread_provision', 'Ask the Computer owner about setup',
    'Ask the Computer owner to approve setup for a ticket.',
    'Ask for a human decision before an operator installs a dependency or SDK or provisions a Computer. For a standalone start, omit taskId and environmentId. Setup still requires the owner’s decision.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' },
      machineId: { type: 'string', format: 'uuid' }, component: { type: 'string' }, version: { type: 'string' },
      operation: { type: 'string', enum: ['install_dependency', 'install_sdk', 'provision_machine'] } },
    ['machineId', 'operation', 'component', 'version'], false),
  tool('dev_thread_review', 'Review the published ticket head',
    'Request an independent review of a published ticket revision.',
    'Only for a project that sets a delivery reviewer, or a review a workflow asked for. Otherwise use dev_thread_send and '
    + 'have the ticket session launch the reviewer as its own subagent. Starts an independent T3 review on a separate worktree '
    + 'pinned to the published head. Repeat while pending and after each push. Use the returned review sessionId for delivery decisions.',
    { sessionId, head: { type: 'string', pattern: '^[0-9a-f]{40}$' },
      workflowRequestId: { type: 'string', format: 'uuid', description: 'Only for a requested workflow review. Reuse its exact request ID.' } },
    ['sessionId', 'head'], false),
  tool('dev_thread_publish', 'Publish ticket pull request',
    'Open or recover the ticket’s pull request for the pushed revision.',
    'For a released session, this only verifies an already-linked merged PR without publishing or carrying reviews; '
    + 'to reconcile an open unlinked PR from an ended session and continue its branch, call dev_thread_start. '
    + 'After the writer pushes its assigned branch, verify the full head SHA with the host and open or recover '
    + 'this ticket’s one PR. '
    + 'If the session opened the pull request itself, this links it to the ticket, also while the session works. Then Nessie '
    + 'follows its state, conflicts and comments, and tells the session. The answer has the state on the host right now: '
    + 'head, base, draft and conflicts. Call it again with the current head to check, or to retry after a lost reply. '
    + 'For a single PR that merged before linking, set merged:true with pullRequestUrl and its final head on the '
    + 'idle ticket writer. This also covers a move to a settled destination during an unconfirmed send. '
    + 'This cannot create or merge a PR. If it returns settlementRef, verify that the move is '
    + 'finished with no remaining work before repeating the exact call with that reference for settlement.',
    { sessionId, head: { type: 'string', pattern: '^[0-9a-f]{40}$' }, pullRequestUrl: { type: 'string' },
      merged: { type: 'boolean', enum: [true] }, settlementRef: { type: 'string', format: 'uuid' } },
    ['sessionId', 'head'], false),
  tool('dev_thread_coordinate', 'Coordinate ticket specialists',
    'Answer ticket writers’ engineering questions and coordinate specialists.',
    'For any ticket session, use status, then question with the open engineering item id as itemId. '
    + 'Use decide with answers keyed by each question id, or escalate if human authority is needed. '
    + 'Never approve, spend, share secrets or expand scope. For coordinated assignments only, assign saved specialists with a short role brief, selected team practices, '
    + 'the agreed decision, ticket criteria and needed evidence. Use ticket_read, ticket_checklist_read and '
    + 'ticket_evals_read and follow authorized decision links. For UI choose the saved Fable designer. '
    + 'Use status and result to review contributions. Use the returned sourceDelegationId when citing that result '
    + 'in a later brief, instruction or answer. Use release to queue approved guidance in order. '
    + 'Use question to read an independently classified engineering request. Use decide with answers when the '
    + 'answer follows from the existing brief. Otherwise use escalate with the itemId to ask the ticket owner. '
    + 'For pending questions check agentCanDecide, approvalStatus and privateCardDelivered in status. '
    + 'An ID alone does not confirm card delivery. '
    + 'Protected and unclassified requests stay outside this tool. '
    + 'Model requests record a live checked preference for a later supported launch.',
    { sessionId,
      action: { type: 'string', enum: ['assign', 'status', 'result', 'release', 'question', 'decide', 'escalate', 'model'] },
      role: { type: 'string', enum: ['design', 'architect', 'tester', 'researcher'] },
      agentId: requestKey, itemId: requestKey, evidence: { type: 'string', maxLength: 6500 },
      answers: { type: 'object', additionalProperties: { type: 'string' } }, sourceDelegationIds,
      requestKey, selection: modelSelection, reason: { type: 'string', maxLength: 300 },
    }, ['sessionId', 'action'], false),
  tool('dev_thread_send', 'Message ticket thread', 'Send instructions to a linked ticket thread.',
    'Tell the ticket session what to do next: a fix, a test, a review. Read it first. A message interrupts a working '
    + 'session, so leave one that makes progress alone and do not ask it for reports. For a review, have it launch the '
    + 'reviewer as its own subagent with the model and effort your instructions name, read-only on the pushed commit, fix '
    + 'the real findings and verify the new head. Default to one Neon high reviewer. At three rounds the CTO decides '
    + 'on further focused review within explicit limits and budget. The count alone never requires user approval.',
    { sessionId, requestKey, message, sourceDelegationIds }, ['sessionId', 'requestKey', 'message'], false),
  tool('dev_thread_configure', 'Switch ticket thread provider or model',
    'Switch the provider, model or effort of an idle ticket thread in place.',
    'Change the provider, model or effort of this ticket’s linked T3 session in place using T3 Code’s native configure call, '
    + 'with an exact modelSelection offered for its environment by dev_machines. Wait until the current turn finishes first.',
    { sessionId, requestKey, modelSelection,
      selectionReason: { type: 'string', description: 'Why this provider or model was selected.' } },
    ['sessionId', 'requestKey', 'modelSelection', 'selectionReason'], false),
  tool('dev_thread_move', 'Move ticket thread to another Computer',
    'Move a ticket thread to an approved Computer and change its provider or model.',
    'Move this ticket’s linked T3 session to another granted Computer from dev_machines (for example when a required '
    + 'provider, model, quota or platform is available there), keeping the same sessionId, branch and pull request. '
    + 'For an existing handoff use dev_thread_read imports:true and dev_thread_recover first. Configure separately. Otherwise make sure the session is idle and has committed and pushed its branch first, and pass an '
    + 'optional continuation message.',
    { sessionId, requestKey, environmentId: { type: 'string', format: 'uuid' },
      t3ProjectId: { type: 'string', description: 'The T3 project id in the destination environment.' },
      modelSelection, selectionReason: { type: 'string', description: 'Why this Computer and provider/model were selected.' },
      message, platform: { type: 'string', enum: ['linux', 'macos', 'windows'] },
      requires: { type: 'array', items: { type: 'string' } } },
    ['sessionId', 'requestKey', 'environmentId', 't3ProjectId', 'modelSelection', 'selectionReason'], false),
  tool('dev_thread_read', 'Read ticket thread', 'Read a page of activity from a linked ticket thread.',
    'Read a page of activity from a linked ticket thread (newest first, 10 items by default; compact tool/status summaries unless verbose:true; pass limit up to 100 if more context is needed). ticketUsage separates external coding harnesses (`rows`, by '
    + 'role, provider, model and effort, including discovered delegated child threads, not billed by Nessie) from Nessie\'s own agent runs (`agentRows`, by billing source `billed`/`subscription`/`local`, provider and model). A null count was not reported; with incompleteRuns or missingRuns the counts are a minimum. '
    + 'childApprovalPending is present only for an observed subagent approval. An empty parent queue or an absent '
    + 'flag cannot confirm approval. Check T3 before withdrawing an escalation. '
    + 'After the session ends, for example because its pull request merged, dev_machines still returns its endedSessionId. '
    + 'Use pullRequest: true with only sessionId to read the linked PR\'s current state, draft/conflict status, check summary, '
    + 'recent reviews, inline comments, and discussion comments directly from GitHub or Forgejo (even if the T3 session ended). '
    + 'For open GitHub PRs, baseHead is the target branch tip at read time. Null means unverified. '
    + 'Use mergedEvidence: true with only sessionId to verify merged PRs, checks and base ancestry directly on the host, '
    + 'even if the original T3 session is offline. Null ancestry is unknown. With imports:true inspect verified destinations, '
    + 'their shareable work and pending questions. A deferred check stopped at the original. Read its notice first. '
    + 'For peer failures unavailableSources gives environmentId, '
    + 'machineId and typed reason (both IDs are null for access_unavailable). Pass importRef to inspect one copy. Check imports and merged '
    + 'evidence separately. In a project conversation use dev_t3_readiness with projectId and ticketStatus:true. '
    + 'In a ticket run, list its sessions and shared status references with references:true '
    + 'and optional after from the previous page. Other modes require sessionId. Never steer a statusOnly reference. '
    + 'For checkTransfers read the owning session with transfers:true separately after merge and settlement. '
    + 'Check every original Computer for a confirmed receipt. '
    + 'An archiveOnly row lets the owner check settlement without opening a transcript. '
    + 'projectGroupPending marks an open session to group once with dev_thread_group and project.',
    { sessionId, references: { type: 'boolean', enum: [true] }, imports: { type: 'boolean' }, importRef,
      pullRequest: { type: 'boolean', enum: [true] }, mergedEvidence: { type: 'boolean' },
      transfers: { type: 'boolean', enum: [true] }, verbose: { type: 'boolean' },
      before: { type: 'string' }, after: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
    [], true),
  tool('dev_thread_wait', 'Wait for ticket thread', 'Wait up to 30 seconds for a linked ticket thread.', null,
    { sessionId, timeoutMs: { type: 'integer', maximum: 30_000 } }, ['sessionId'], true),
  tool('dev_thread_organize', 'Organize ticket session',
    'Move, snooze or retire a specific ticket session.',
    'Change an exact session of this ticket or work unit. Keep its main writer open through review. '
    + 'Use reference or unreference with sessionId and ticketId to share status with another active ticket '
    + 'under the same assignment rule. Only the owning ticket can manage the session. '
    + 'Snooze requires snoozedUntil. Use retire only to settle or archive an explicitly superseded writer. '
    + 'For an unconfirmed transfer source after merge, pass its current transferRef, sessionId, action settle '
    + 'and retire:true. This records settlement at the source and preserves its archive state. Read transfers again. '
    + 'For archiveOnly, verify its replacement and any holds, then use settle with retire:true and recheck references.',
    { sessionId, workUnitId: { type: 'string', format: 'uuid', description: 'Required when the session is linked to a work unit.' },
      ticketId: { type: 'string', format: 'uuid' },
      transferRef: { type: 'string', description: 'Source reference from transfers:true. Only with settle and retire.' },
      action: { type: 'string', enum: ['reference', 'unreference', 'pin', 'unpin', 'snooze', 'unsnooze', 'settle', 'unsettle', 'archive', 'unarchive'] },
      snoozedUntil: { type: 'string', format: 'date-time' }, retire: { type: 'boolean', enum: [true] } },
    ['sessionId', 'action'], false),
  tool('dev_thread_group', 'Group ticket session',
    'Assign, create or clear a group for a ticket session.',
    'Use project to put an open session in the T3 Code group of its project, the same one on every Computer. It never '
    + 'moves a session out of another group or back into one somebody removed it from, so it is safe to repeat. Use the '
    + 'other actions only when a person or the project’s instructions ask: group assigns an exact group and replaces the current one, create_group makes '
    + 'one by name, ungroup clears it. Groups change nothing about the session or its ticket.',
    { sessionId, workUnitId: { type: 'string', format: 'uuid', description: 'Required when the session is linked to a work unit.' },
      action: { type: 'string', enum: ['project', 'group', 'create_group', 'ungroup'] },
      name: { type: 'string', maxLength: 80 }, group: { type: 'object', required: ['id', 'name'],
        properties: { id: { type: 'string' }, name: { type: 'string' }, color: { type: 'string' },
          icon: { type: 'object', properties: { kind: { type: 'string', enum: ['emoji', 'lucide', 'monogram'] },
            emoji: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' }, color: { type: 'string' } } } } } },
    ['sessionId', 'action'], false),
  tool('dev_thread_interrupt', 'Interrupt ticket thread',
    'Stop the current run or permanently retire the ticket writer.',
    'Interrupt the current run. Set retire to permanently withdraw this writer and archive its thread.',
    { sessionId, requestKey, retire: { type: 'boolean' } }, ['sessionId', 'requestKey'], false),
]
