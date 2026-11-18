import { loadConfig } from '@nessie/config'
import { SlackApiError, SlackClient, type SlackFetchLike } from '@nessie/comms-providers'
import { SLACK_MESSAGE_POST_TOOL_ID, safeFetch } from '@nessie/runtime'
import { loadCommsSyncCredential, markCommsConnectionNeedsReauthorization } from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'

/**
 * `slack_message_post`: one message posted as the requesting person, in a
 * conversation their own Slack connection in this team imported. The tool is
 * approval-gated by its definition, so this runs only after the person
 * approved these exact arguments (docs/standards/comms-connector.md).
 *
 * It fails closed before Slack is called when the connection's granted scopes
 * do not include `chat:write`, which every connection made before Nessie asked
 * for it lacks. The call is never retried: a Slack answer that is not a clear
 * success or refusal may mean the message was posted, so it says so instead.
 */

/** The user-token scope Slack requires for `chat.postMessage` as the person. */
export const SLACK_POST_SCOPE = 'chat:write'

const PostSchema = z.object({
  conversationId: z.string().trim().regex(/^[A-Z0-9]{2,40}$/),
  text: z.string().trim().min(1).max(4000),
  threadId: z.string().trim().regex(/^[0-9]{1,12}\.[0-9]{1,8}$/).optional(),
}).strict()

const RECONNECT = 'Reconnect Slack on the Slack page (Apps › Integrations › Slack) to allow posting, then ask again.'
const SLACK_TIMEOUT_MS = 15_000

const grantedScopes = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/** Slack's own fixed host, through the pinned sender with a bound on the wait. */
const slackFetch: SlackFetchLike = (input, init) => safeFetch(
  String(input instanceof Request ? input.url : input),
  { ...init, body: init?.body === undefined || init.body === null ? undefined : String(init.body),
    signal: AbortSignal.timeout(SLACK_TIMEOUT_MS) },
)

/** Replaceable only so a test can stand in for Slack; production uses the pinned sender and the shared loader. */
export type SlackPostDeps = {
  /** The operator's `integrations.slackPostingEnabled`, read from the deployment's config when absent. */
  postingEnabled?: boolean
  fetchImpl?: SlackFetchLike
  loadCredential?: (connectionId: string) => Promise<{ credential: { accessToken: string } }>
}

export const runSlackMessagePostTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: SlackPostDeps = {},
): Promise<ToolExecutionResult> => {
  // The run never offers this tool while posting is off; a call that reaches here anyway is refused first.
  if (!(deps.postingEnabled ?? loadConfig().integrations.slackPostingEnabled)) {
    throw new Error('Posting to Slack is not available yet: the Nessie operator has to enable it first.')
  }
  const args = PostSchema.parse(input)
  const ownerUserId = resolveEffectiveUserId(context)
  if (!ownerUserId) throw new Error('I can only post to Slack for a person who asked me to.')
  // The conversation must be one the person's own connection in this team knows.
  const resource = await context.prisma.commsResource.findFirst({
    where: {
      externalId: args.conversationId,
      connection: {
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),
        ownerUserId,
        provider: 'slack',
        status: { not: 'disconnected' },
      },
    },
    select: { connection: { select: { id: true, status: true, grantedScopes: true } } },
  })
  if (!resource) {
    throw new Error('That conversation is not one of your connected Slack conversations. Nothing was posted.')
  }
  const { connection } = resource
  // A sync error leaves the token usable; a rejected token does not.
  if (connection.status === 'needs_reauthorization') throw new Error(`Slack needs you to sign in again. ${RECONNECT}`)
  if (!grantedScopes(connection.grantedScopes).includes(SLACK_POST_SCOPE)) {
    throw new Error(`Your Slack connection does not allow posting yet. ${RECONNECT}`)
  }
  // The shared loader refreshes an expired token under the credential row's compare-and-swap.
  const credential = await (deps.loadCredential ?? ((connectionId: string) => loadCommsSyncCredential(context.prisma, {
    connectionId, encryptionSecret: resolveWorkerAtRestKeyRing(),
  })))(connection.id)
  const client = new SlackClient({
    fetchImpl: deps.fetchImpl ?? slackFetch, sleep: async () => undefined, maxRetries: 0, retryAfterCapMs: 0,
  })
  try {
    const posted = await client.call<{ ok: boolean; channel?: string; ts?: string }>({
      method: 'chat.postMessage',
      token: credential.credential.accessToken,
      params: { channel: args.conversationId, text: args.text, thread_ts: args.threadId },
    })
    return {
      inputSummary: `conversationId=${args.conversationId}${args.threadId ? ` threadId=${args.threadId}` : ''}`,
      outputPreview: JSON.stringify({ posted: true, conversationId: posted.channel ?? args.conversationId,
        messageId: posted.ts ?? null, threadId: args.threadId ?? null }),
      toolName: SLACK_MESSAGE_POST_TOOL_ID,
    }
  } catch (error) {
    if (!(error instanceof SlackApiError)) {
      throw new Error('Slack did not confirm the post. Check the conversation before asking me to post again.')
    }
    if (error.needsReauthorization) {
      await markCommsConnectionNeedsReauthorization(context.prisma, connection.id)
      throw new Error(`Slack no longer accepts this connection. ${RECONNECT}`)
    }
    if (error.code === 'missing_scope') {
      throw new Error(`Your Slack connection does not allow posting yet. ${RECONNECT}`)
    }
    if (error.code === 'not_in_channel' || error.code === 'channel_not_found' || error.code === 'is_archived') {
      throw new Error('Slack refused the post: you are not a member of that conversation, or it is archived.')
    }
    if (error.code === 'ratelimited') throw new Error('Slack is rate limiting posts. Nothing was posted; try later.')
    if (error.retryable) {
      throw new Error('Slack did not confirm the post. Check the conversation before asking me to post again.')
    }
    throw new Error(`Slack refused the post (${error.code}). Nothing was posted.`)
  }
}
