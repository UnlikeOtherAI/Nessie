import type { PrismaClient } from '@prisma/client'
import {
  chooseBrowserSession,
  findLiveSessionsForRun,
  isBrowserSessionKind,
  type BrowserSessionChoice,
  type BrowserSessionKind,
  type BrowserSessionRefusal,
} from '@nessie/browser-cloud'
import { BROWSER_ACT_TOOL_ID, BROWSER_CONTROL_TOOL_ID, BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { isBrowserWriteTool } from '../execute/private-conversation-write-gate.js'
import type { RunContext } from '../execute/types.js'
import { resolveBrowserPrincipal } from './browser-principal.js'

/** What a run knows that decides its browser session. */
export type RunBrowserFacts = {
  agentId: string
  agentIdentity?: { visibility: 'team' | 'private'; ownerUserId: string | null }
  channel: { id: string; organizationId: string }
  prisma: PrismaClient
  run: { id: string; principalUserId?: string | null; threadId: string }
  actorContext?: { actionContext: { uoaIdentity?: UoaSessionIdentity } }
  uoaIdentity?: UoaSessionIdentity
}

type BrowserWriteContext = {
  agent: Pick<RunContext['agent'], 'id' | 'visibility' | 'ownerUserId'>
  channel: Pick<RunContext['channel'], 'id' | 'organizationId'>
  consumedSources: Pick<RunContext['consumedSources'], 'privateConversationSources'>
  run: Pick<RunContext['run'], 'id' | 'principalUserId' | 'threadId'>
}

/** The kind a call named, if it named a valid one. */
export const requestedSessionKind = (args: Record<string, unknown>): BrowserSessionKind | null =>
  isBrowserSessionKind(args.session) ? args.session : null

/**
 * A verb's own arguments, without the cloud-only `session` choice: the verbs
 * are the executor's closed grammar, whose schemas refuse any other key.
 */
export const verbArguments = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'session'))

/**
 * The session this run's `browser_open` lands in: the plan's table
 * (`chooseBrowserSession`), for the person the run is for — the private
 * agent's owner, the run's principal, or the one member of the home.
 */
export const chooseRunBrowserSession = async (
  facts: RunBrowserFacts,
  requested: BrowserSessionKind | null,
): Promise<BrowserSessionChoice | BrowserSessionRefusal> => {
  const uoaIdentity = facts.uoaIdentity ?? facts.actorContext?.actionContext.uoaIdentity
  return chooseBrowserSession(facts.prisma, {
    organizationId: facts.channel.organizationId,
    agentId: facts.agentId,
    channelId: facts.channel.id,
    threadId: facts.run.threadId,
    personUserId: await resolveBrowserPrincipal(facts),
    requested,
    ...(uoaIdentity ? { uoaIdentity } : {}),
  })
}

/**
 * Which session a browser write targets, for the private-conversation gate:
 * the session `browser_open` would choose, or the live browser `browser_act`
 * drives. Null when there is no such session; the tool itself refuses then.
 */
export const browserWriteTarget = async (
  facts: RunBrowserFacts,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ kind: BrowserSessionKind; ownerUserId: string | null } | null> => {
  const requested = requestedSessionKind(args)
  if (toolName === BROWSER_OPEN_TOOL_ID) {
    const choice = await chooseRunBrowserSession(facts, requested)
    if ('refused' in choice) return null
    return { kind: choice.kind, ownerUserId: choice.kind === 'personal' ? choice.userId : null }
  }
  if (toolName === BROWSER_ACT_TOOL_ID || toolName === BROWSER_CONTROL_TOOL_ID) {
    const live = await findLiveSessionsForRun(facts.prisma, facts.run.id, requested)
    const [session] = live
    if (!session || live.length > 1) return null
    return { kind: session.sessionKind, ownerUserId: session.agentBrowser?.principalUserId ?? null }
  }
  return null
}

/**
 * `browserWriteTarget` for a call being authorized. Only a run that has read
 * private conversation material needs it, so nothing is read otherwise.
 */
export const runBrowserWriteTarget = async (
  prisma: PrismaClient,
  context: BrowserWriteContext,
  actorContext: NonNullable<RunBrowserFacts['actorContext']>,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ kind: BrowserSessionKind; ownerUserId: string | null } | null> =>
  isBrowserWriteTool(toolName, args) && context.consumedSources.privateConversationSources().length > 0
    ? browserWriteTarget({
      agentId: context.agent.id,
      agentIdentity: { visibility: context.agent.visibility ?? 'team', ownerUserId: context.agent.ownerUserId ?? null },
      channel: context.channel,
      prisma,
      run: context.run,
      actorContext,
    }, toolName, args)
    : null
