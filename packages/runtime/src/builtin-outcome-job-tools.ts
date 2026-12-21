import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const jobId = { type: 'string', format: 'uuid', description: 'The outcome job id returned by outcome_job_start.' }

export const OUTCOME_JOB_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'outcome_job_open', requiresLiveRequester: true, category: 'agents', label: 'Open Outcome Job',
    summary: 'Resume a job from an earlier turn in this conversation.',
    description: 'On a later request about a job, find the requester’s still-readable jobs in this '
      + 'conversation. Omit jobId to list or select one. An exact jobId must still belong to this '
      + 'conversation and requester. This attaches the selected job to the current run so its plan can '
      + 'be revised or its work continued; it never creates an agent or grants access.',
    safe: true,
    parameters: { type: 'object', properties: { jobId: { ...jobId,
      description: 'Omit to discover entitled jobs in this conversation; supply an exact id to select one.',
    } } },
  },
  {
    id: 'outcome_job_start', requiresLiveRequester: true, category: 'agents', label: 'Start Outcome Job',
    summary: 'Track an outcome in this conversation with one accountable lead.',
    description: 'Create an outcome job for the person’s request in this conversation. Choose a concise title and '
      + 'state the requested result, not an inferred task category. Select the current agent when it can own the '
      + 'outcome, or Delivery Manager when a separate lead is needed. This is your judgement from the request, '
      + 'not a keyword or complexity rule. Simple work may need no team.',
    safe: false,
    parameters: { type: 'object', properties: {
      title: { type: 'string', minLength: 1, maxLength: 160 },
      outcome: { type: 'string', minLength: 1, maxLength: 4000 },
      lead: { type: 'string', enum: ['current', 'delivery_manager'] },
    }, required: ['title', 'outcome'] },
  },
  {
    id: 'outcome_job_discover', category: 'agents', label: 'Inspect Job Setup',
    summary: 'Inspect entitled work systems, agents and model profiles for this job.',
    description: 'A bounded read for a job lead or background Designer. Inspect only the systems relevant to '
      + 'the requested outcome; missing inventory is unknown. This grants no setup authority or identity tools.',
    safe: true,
    parameters: { type: 'object', properties: {
      jobId, projectId: { type: 'string', format: 'uuid', description: 'Optional project explicitly chosen for inspection.' },
    }, required: ['jobId'] },
  },
  {
    id: 'outcome_job_design', category: 'agents', label: 'Request Job Design',
    summary: 'Ask Agent Designer for a team proposal that returns to this job.',
    description: 'Ask the built-in Agent Designer for a design when the job needs a configured team or new '
      + 'capabilities. Give the outcome and the systems or constraints already known. The Designer can inspect '
      + 'authorized information but cannot change setup on this background assignment. Its design returns to '
      + 'the lead; review it and present one concrete setup proposal for the person to accept.',
    safe: false,
    parameters: { type: 'object', properties: {
      jobId, brief: { type: 'string', minLength: 1, maxLength: 8000 },
    }, required: ['jobId', 'brief'] },
  },
  {
    id: 'outcome_job_propose', category: 'agents', label: 'Propose Job Team',
    summary: 'Present one concrete team and scope for approval.',
    description: 'Save a concrete setup revision and present its approval card in the originating conversation. '
      + 'Include roles, actual profile ids where selected, allowed actions and resources, destination and audience, '
      + 'deliverables, and a cost estimate with source/date/units. A suggested effort is optional advice and never '
      + 'stops the job. Do not create agents or grant resources before approval. An accepted setup is reused for '
      + 'ordinary assignments without another team approval. For specialist drafts that everyone in the team can review, '
      + 'name each requested action (clients_message_prepare or clients_message_revise) in allowedActions and use '
      + 'destination {kind: "external", ref: "clients_outbox", audience: "team"}. '
      + 'Explain team visibility before approval. This never sends.',
    safe: false,
    parameters: { type: 'object', properties: {
      jobId,
      scope: { type: 'object', properties: {
        resourceRefs: { type: 'array', items: { type: 'string' }, description: 'Specific resources to read or act on.' },
        allowedActions: { type: 'array', items: { type: 'string' }, description: 'Concrete permitted actions.' },
        audience: { type: 'object', properties: { kind: { type: 'string', enum: ['private', 'project'] },
          projectId: { type: 'string', format: 'uuid' } }, required: ['kind'] },
        destination: { type: 'object', properties: { kind: { type: 'string',
          enum: ['thread', 'project', 'external'] }, ref: { type: 'string' },
          audience: { type: 'string', enum: ['team'], description: 'Required only for the shared Clients Outbox.' },
        }, required: ['kind', 'ref'] },
      }, required: ['resourceRefs', 'allowedActions', 'audience'] },
      budget: { type: 'object', properties: {
        currency: { type: 'string', enum: ['USD'] },
        maxCostCents: { type: 'integer', minimum: 0 },
        maxTokens: { type: 'integer', minimum: 1 },
        maxToolCalls: { type: 'integer', minimum: 1 },
      }, required: ['currency'], description: 'Optional suggested effort in money, tokens or tool calls. Advice only.' },
      estimate: { type: 'object', properties: {
        amountCents: { type: 'integer', minimum: 0 }, currency: { type: 'string' },
        unit: { type: 'string' }, source: { type: 'string' }, asOf: { type: 'string', format: 'date-time' },
      }, required: ['amountCents', 'currency', 'unit', 'source', 'asOf'] },
      proposedAgents: { type: 'array', items: { type: 'object', properties: {
        key: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' },
        instructions: { type: 'string' }, routingProfileId: { type: 'string', format: 'uuid' },
        toolIds: { type: 'array', items: { type: 'string' } },
      }, required: ['key', 'name', 'role', 'instructions', 'toolIds'] } },
      members: { type: 'array', items: { type: 'object', properties: {
        coordinatorAgentId: { type: 'string', format: 'uuid' }, proposedCoordinatorKey: { type: 'string' },
        specialistAgentId: { type: 'string', format: 'uuid' }, proposedAgentKey: { type: 'string' },
        purpose: { type: 'string' }, lifetime: { type: 'string', enum: ['borrowed', 'job_only'] },
        routingProfileId: { type: 'string', format: 'uuid' },
      }, required: ['purpose', 'lifetime'], description: 'Each endpoint uses either existing agent id or proposed key.' } },
      deliverables: { type: 'array', items: { type: 'string' } },
      diagram: { type: 'object', description: 'Optional inert proposed operating diagram with nodes, edges, '
        + 'readiness and evidence. Use the card diagram vocabulary; this grants no authority.' },
    }, required: ['jobId', 'scope', 'proposedAgents', 'members', 'deliverables'] },
  },
  {
    id: 'outcome_job_present', category: 'agents', label: 'Present Job Setup',
    summary: 'Show the saved team proposal for approval in the original conversation.',
    description: 'Use after a background lead or Designer returns a proposal. Present the exact saved revision '
      + 'in the originating conversation as one Accept/Edit/Decline card. No setup is applied before acceptance.',
    safe: false,
    parameters: { type: 'object', properties: { jobId, revisionId: {
      type: 'string', format: 'uuid',
    } }, required: ['jobId', 'revisionId'] },
  },
  {
    id: 'outcome_job_approve', category: 'agents', label: 'Apply Approved Job Setup',
    summary: 'Apply the exact job setup accepted on its card.',
    description: 'Run only from the prepared Accept action on the setup card. The server checks the card response, '
      + 'approving person and immutable revision. A model-provided statement of acceptance is never authority.',
    safe: false,
    parameters: { type: 'object', properties: { jobId, revisionId: {
      type: 'string', format: 'uuid',
    }, outboxAudience: { type: 'string', enum: ['team'], description: 'Set by the presenting card only.' } },
    required: ['jobId', 'revisionId'] },
  },
  {
    id: 'outcome_job_artifact', category: 'agents', label: 'Record Job Deliverable',
    summary: 'Attach a verified durable result to an outcome job.',
    description: 'Record a typed document, attachment, dataset or other durable resource reference after '
      + 'checking it exists and is accessible to the intended audience. The server rechecks resource ACL and '
      + 'preserves disclosure lineage. This does not publish or widen access.',
    safe: false,
    parameters: { type: 'object', properties: { jobId,
      kind: { type: 'string', enum: ['document', 'attachment', 'task', 'external'] },
      resourceId: { type: 'string' },
      summary: { type: 'string' },
    }, required: ['jobId', 'kind', 'resourceId'] },
  },
  {
    id: 'outcome_job_access_block', category: 'agents', label: 'Record Missing Job Access',
    summary: 'Keep an unfinished operation and exact missing access attached to the job.',
    description: 'Record one precise resource and operation blocked by missing login or grant. '
      + 'The job remains resumable after the real access flow completes. Do not record a generic readiness '
      + 'warning as a block or infer a grant from a setup card.',
    safe: false,
    parameters: { type: 'object', properties: { jobId,
      operationKey: { type: 'string', description: 'Stable idempotency key for this unfinished operation.' },
      operation: { type: 'string', description: 'The exact action to retry after access is verified.' },
      resourceKind: { type: 'string', enum: ['connector_tool', 'executor', 'browser'] },
      resourceId: { type: 'string', format: 'uuid',
        description: 'MCP instance or executor id, or for browser the browser session id '
          + 'browser_login_request reported, according to resourceKind.' },
      toolId: { type: 'string', format: 'uuid',
        description: 'ToolRegistryEntry id required for connector_tool.' },
      grantOperationKey: { type: 'string',
        description: 'Exact executor operation grant key required for executor; not prose.' },
      completedEffects: { type: 'array', items: { type: 'string' },
        description: 'Durable operations already completed; the continuation must not repeat these.' },
    }, required: ['jobId', 'operationKey', 'operation', 'resourceKind', 'resourceId'] },
  },
  {
    id: 'outcome_job_save_team', requiresLiveRequester: true, category: 'agents', label: 'Save Job Team',
    summary: 'Keep the approved job team for future work when the person asks. ',
    description: 'Save the already approved roster as an ordinary reusable team only when the requester explicitly '
      + 'asks to keep it. The job’s private context, results, temporary branches and access grants do not become '
      + 'team instructions or recurring triggers. The server rechecks live ownership and current approval.',
    safe: false,
    parameters: { type: 'object', properties: { jobId: { ...jobId,
      description: 'Omit to resolve an approved team in this conversation; choose by returned title if several exist.',
    } } },
  },
  {
    id: 'outcome_job_stop', requiresLiveRequester: true, category: 'agents', label: 'Stop Outcome Job',
    summary: 'Stop an unfinished job and its pending branches on the requester’s instruction.',
    description: 'Use when the requester explicitly stops or declines the proposed job in its original '
      + 'conversation. The server checks live ownership and source access, cancels pending work, and '
      + 'leaves shared agent identities unchanged. This does not save a team or publish work.',
    safe: false,
    parameters: { type: 'object', properties: { jobId }, required: ['jobId'] },
  },
  {
    id: 'outcome_job_finish', category: 'agents', label: 'Finish Outcome Job',
    summary: 'Settle a job after checking its deliverables and unfinished work.',
    description: 'Finish the job after verifying results. Report saved artifact references and any precise blocker. '
      + 'Cleanup of job-only agents may follow independently and must not withhold an already delivered result.',
    safe: false,
    parameters: { type: 'object', properties: { jobId }, required: ['jobId'] },
  },
]
