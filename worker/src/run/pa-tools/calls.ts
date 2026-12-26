import {
  CallLinkError,
  CallLinkProviderSchema,
  CallStartError,
  createCallLinkForTeamUser,
  publishCallStartedRealtime,
  startCallForUser,
} from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId } from './access.js'
import { GOOGLE_SETTINGS_LINK, MICROSOFT_365_LINK } from './settings-links.js'

const MeetingLinkCreateInputSchema = z.object({
  teamId: z.string().uuid(),
  provider: CallLinkProviderSchema.optional(),
}).strict()

const CallStartInputSchema = z.object({
  channelId: z.string().uuid(),
  provider: CallLinkProviderSchema.optional(),
}).strict()

const requireRequestingUser = (context: BuiltinToolRuntimeContext): void => {
  if (resolveEffectiveUserId(context)) return
  throw new Error(
    'I can only create or start a call when a person asks me directly.',
  )
}

const rethrowCallLinkError = (error: CallLinkError): never => {
  const code = String(error.code)
  if (code === 'GOOGLE_NOT_CONNECTED') {
    throw new Error(
      `Connect your Google account in ${GOOGLE_SETTINGS_LINK}, then ask me to create the Meet link again.`,
    )
  }
  if (code === 'MEET_SCOPE_MISSING') {
    throw new Error(
      `I need permission to create Google Meet links. Open ${GOOGLE_SETTINGS_LINK} to grant it, then ask me again.`,
    )
  }
  if (code === 'GOOGLE_REAUTH_REQUIRED') {
    throw new Error(
      `Your Google connection needs reauthorizing. Open ${GOOGLE_SETTINGS_LINK} and reconnect, then ask me again.`,
    )
  }
  if (error.code === 'MICROSOFT_NOT_CONNECTED') {
    throw new Error(`Connect Microsoft on ${MICROSOFT_365_LINK}, then ask me to create the Teams link again.`)
  }
  if (error.code === 'TEAMS_SCOPE_MISSING') {
    throw new Error(`I need permission to create Teams meeting links. Grant it on ${MICROSOFT_365_LINK}, `
      + 'then ask me again.')
  }
  if (error.code === 'MICROSOFT_REAUTH_REQUIRED') {
    throw new Error(`Your Microsoft connection needs signing in again. Open ${MICROSOFT_365_LINK}, `
      + 'then ask me again.')
  }
  if (error.code === 'MICROSOFT_ACCOUNT_AMBIGUOUS') {
    throw new Error('You have more than one Microsoft account connected. Tell me which address to use, '
      + `or disconnect the one you do not want on ${MICROSOFT_365_LINK}.`)
  }
  if (error.code === 'TEAMS_LINK_FAILED') {
    throw new Error('Microsoft Teams could not create a link. Teams meetings need a work or school account; '
      + 'try again shortly if yours is one.')
  }
  if (error.code === 'TEAM_NOT_FOUND') throw new Error('Team not found')
  if (error.code === 'MEET_LINK_FAILED') {
    throw new Error('Google Meet could not create a link. Try again shortly.')
  }
  throw new Error('The selected call provider is not configured.')
}

const rethrowCallStartError = (error: CallStartError): never => {
  if (error.code === 'CHANNEL_NOT_FOUND') throw new Error('Channel not found')
  if (error.code === 'CHANNEL_SYSTEM_MANAGED') {
    throw new Error('Calls are not available in the Personal Assistant DM')
  }
  if (error.code === 'CALL_REQUIRES_PARTICIPANTS') {
    throw new Error('Calls require at least two channel members')
  }
  throw new Error('An active call already exists for this channel')
}

export const runMeetingLinkCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = MeetingLinkCreateInputSchema.parse(input)
  requireRequestingUser(context)
  const member = await resolveActingMember(context)

  try {
    // The run's own tenant — the organisation of the channel this conversation
    // is happening in, re-read by `resolveActingMember` — mirroring what
    // `POST /api/v1/messaging/meetings/links` passes from the session. A PA cannot carry
    // home-org authority into another UOA organisation, and the shared seam
    // refuses a team outside it with the same `Team not found`.
    const link = await createCallLinkForTeamUser(context.prisma, {
      // Mirrors the route exactly: the team is named in the tool argument, so
      // the person must be in it.
      entitlement: 'team_member',
      sourceActor: member.actorContext,
      organizationId: member.organizationId,
      teamId: args.teamId,
      userId: member.userId,
      ...(args.provider ? { provider: args.provider } : {}),
    }, { encryptionSecret: context.executorCommandEncryptionSecret })
    return {
      inputSummary: `teamId=${args.teamId}${args.provider ? ` provider=${args.provider}` : ''}`,
      outputPreview: JSON.stringify(link),
      toolName: 'meeting_link_create',
    }
  } catch (error) {
    if (error instanceof CallLinkError) rethrowCallLinkError(error)
    throw error
  }
}

export const runCallStartTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = CallStartInputSchema.parse(input)
  requireRequestingUser(context)
  const member = await resolveActingMember(context)

  try {
    // A named channel cannot adopt another tenant. Preserve the original
    // selected-team caller carried by this run, including its immutable custody.
    const call = await startCallForUser(context.prisma, {
      sourceActor: member.actorContext,
      expectedOrganizationId: member.organizationId,
      actingUserId: member.userId,
      channelId: args.channelId,
      createdViaAgentId: context.agentId,
      ...(args.provider ? { provider: args.provider } : {}),
    }, { assuranceResolver: context.uoaAssuranceResolver,
      callLink: { encryptionSecret: context.executorCommandEncryptionSecret } })

    // The REST route publishes this after committing. The channel banner is
    // best effort; durable ring jobs created by startCallForUser still deliver
    // the actual calls when a realtime publication is temporarily unavailable.
    try {
      await publishCallStartedRealtime(context.prisma, context.realtimeTransport, call.id)
    } catch {
      // Keep the committed call and its ring jobs, matching the REST route.
    }

    return {
      inputSummary: `channelId=${args.channelId}${args.provider ? ` provider=${args.provider}` : ''}`,
      outputPreview: JSON.stringify({
        callId: call.id,
        meetingUri: call.meetingUri,
        provider: call.provider,
        status: call.status,
      }),
      toolName: 'call_start',
    }
  } catch (error) {
    if (error instanceof CallStartError) rethrowCallStartError(error)
    if (error instanceof CallLinkError) rethrowCallLinkError(error)
    throw error
  }
}
