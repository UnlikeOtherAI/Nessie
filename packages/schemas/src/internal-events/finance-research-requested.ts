import { z } from 'zod'

import { defineInternalEvent } from '../internal-event-definition.js'

/**
 * The worked example of docs/standards/internal-events.md: what a future
 * finance feature would write to wake a research agent, and nothing else.
 *
 * **Not shipped.** It is not in `INTERNAL_EVENTS`; the engine's test suites
 * and the Triggers editor's preview fixture register it
 * (`registerInternalEventFixture`) to prove the machinery end to end with an
 * event no production code fires.
 */
export const FINANCE_RESEARCH_REQUESTED_EVENT = defineInternalEvent({
  name: 'finance.research_requested',
  labelKey: 'internalEvents.finance.research_requested.label',
  descriptionKey: 'internalEvents.finance.research_requested.description',
  description: 'Wakes the agent for every research request from the finance feature, in that request\'s own thread.',
  purpose: 'finance.research',
  payloadSchema: z.object({
    requestId: z.string().uuid(),
    correlationId: z.string().min(1).max(200),
    brief: z.object({
      title: z.string().max(200),
      question: z.string().max(4_000),
      constraints: z.array(z.string().max(500)).max(20),
    }).strict(),
    /**
     * Set instead of `brief.question` when the brief is longer than the inline
     * limit: the agent reads it with kb_page_read.
     */
    briefPageId: z.string().uuid().nullable(),
  }).strict(),
  summarySchema: z.object({ requestId: z.string().uuid(), correlationId: z.string().max(200) }).strict(),
  scope: null,
  threads: 'per_subject',
  subjectNoun: 'request',
  trust: 'trusted',
  toolCategories: null,
  targetChannel: 'public_project_channel',
  config: {
    instructions: z.object({
      general: z.string().trim().min(1).max(4_000).describe('How to research a request.'),
    }).strict().describe('Standing instructions, shown in every wake.'),
  },
  result: z.object({
    summary: z.string().max(4_000),
    findings: z.array(z.object({
      claim: z.string().max(1_000),
      confidence: z.enum(['low', 'medium', 'high']),
    }).strict()).max(50),
    sources: z.array(z.string().url()).max(100),
  }).strict(),
  oneLivePerScope: false,
  skipReasons: { request_withdrawn: 'The request was withdrawn before the agent ran.' },
})
