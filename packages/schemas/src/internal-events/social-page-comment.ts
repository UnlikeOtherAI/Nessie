import { z } from 'zod'

import { defineInternalEvent } from '../internal-event-definition.js'

/**
 * A public comment on a connected Facebook Page's post or Instagram account's
 * media wakes the agent a manager put on that channel's comments
 * (docs/plans/2026-09-28-comms/event-triggers.md §8). The comment's words are
 * in neither the payload nor the summary: the agent reads them through
 * `social_comments_list`, quoted between markers, and the delivery stores ids.
 */

/** The run's purpose, and what every piece of the comment path recognises a wake by. */
export const SOCIAL_COMMENT_REPLY_PURPOSE = 'social.comment_reply'

/**
 * How far the comment agent goes alone. `suggest` (the default): a person
 * approves every public reply and hide on its card in the post's thread.
 * `automatic`: the agent acts on its own while its installer still manages
 * the channel and it read nothing the post's readers cannot.
 */
export const SocialCommentModeSchema = z.enum(['suggest', 'automatic'])
export type SocialCommentMode = z.infer<typeof SocialCommentModeSchema>

/**
 * How many public replies agents may post under one post, counted in the
 * send's claiming transaction — the same bounds a customer conversation has.
 */
export const SOCIAL_COMMENT_REPLY_CAPS = { perPostPerHour: 8, perPostPerDay: 30 } as const

/** The longest public reply Meta takes, in characters: Facebook 8 000, Instagram 2 200. */
export const SOCIAL_COMMENT_REPLY_MAX_CHARS = { facebook: 8_000, instagram: 2_200 } as const

export const SocialCommentProviderSchema = z.enum(['facebook', 'instagram'])
export type SocialCommentProvider = z.infer<typeof SocialCommentProviderSchema>

/** What the agent is told: ids only. */
export const SocialPageCommentPayloadSchema = z.object({
  endpointId: z.string().uuid(),
  provider: SocialCommentProviderSchema,
  postId: z.string().min(1).max(200),
  commentId: z.string().min(1).max(200),
  parentCommentId: z.string().max(200).nullable(),
  permalink: z.string().url().nullable(),
}).strict()
export type SocialPageCommentPayload = z.infer<typeof SocialPageCommentPayloadSchema>

/** What the delivery stores: metadata only, read by whoever may read the trigger. */
export const SocialPageCommentSummarySchema = z.object({
  endpointId: z.string().uuid(),
  postId: z.string().max(200),
  commentId: z.string().max(200),
  verb: z.enum(['add']),
}).strict()
export type SocialPageCommentSummary = z.infer<typeof SocialPageCommentSummarySchema>

export const SOCIAL_PAGE_COMMENT_SKIP_SENTENCES = {
  channel_not_sending: 'This channel is not sending replies, so the agent was not woken.',
  comment_removed: 'The comment was removed before the run started, so it did nothing.',
  limit_reached: 'The agent already replied as often as a post allows in this window, so it was not woken.',
} as const

export const SOCIAL_PAGE_COMMENT_EVENT = defineInternalEvent({
  name: 'social.page_comment',
  labelKey: 'internalEvents.social.page_comment.label',
  descriptionKey: 'internalEvents.social.page_comment.description',
  description: 'Wakes the agent for every new public comment on one Facebook Page or Instagram account, '
    + 'in that post\'s own thread.',
  purpose: SOCIAL_COMMENT_REPLY_PURPOSE,
  payloadSchema: SocialPageCommentPayloadSchema,
  summarySchema: SocialPageCommentSummarySchema,
  scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
  threads: 'per_subject',
  subjectNoun: 'post',
  // A stranger who comments again and again folds into one waiting wake, and
  // past these a post wakes nothing until the window moves on.
  // RED PROOF: subjectWakeLimits: { perHour: 12, perDay: 40 },
  trust: 'untrusted',
  toolCategories: { social: 'all', knowledge: 'safe_only' },
  // The platform's own documentation records no source, so a reply built from
  // it could reach the public unseen.
  excludedTools: ['document_read'],
  targetChannel: 'event_owned',
  config: {
    endpointId: z.string().uuid()
      .describe('The Facebook Page or Instagram account whose public comments the agent answers.'),
    mode: SocialCommentModeSchema.default('suggest').describe(
      'suggest: a person approves every public reply on its card in the post\'s thread. '
      + 'automatic: the agent replies publicly on its own.'),
    instructions: z.object({
      general: z.string().trim().min(1).max(4_000).describe('How to answer comments on this channel.'),
    }).strict().optional().describe('Standing instructions, shown in every wake.'),
  },
  result: null,
  oneLivePerScope: true,
  skipReasons: SOCIAL_PAGE_COMMENT_SKIP_SENTENCES,
})
