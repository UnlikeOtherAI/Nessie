import {
  hasBrowserCloudTeamAuthority,
  ensureAgentBrowser,
  releaseSessionsForRun,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'
import type { AgentCardSpec } from '@nessie/schemas'

import { postAgentCard } from '../pa-tools/agent-card-post.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { chooseRunBrowserSession } from './browser-session-target.js'
import { resolveLoginSites, type LoginSitesSchema } from './login-request-sites.js'
import type { z } from 'zod'
import { releaseCdp } from './session-pool.js'

/**
 * `browser_login_request` — the agent asks a person to sign a browser session
 * in (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
 * step 6).
 *
 * The card names the session the login belongs in — the one `browser_open`
 * would choose here: the person's personal session in their private
 * conversation with a personal or global agent, the team session elsewhere.
 * The person signs in through their own direct browser, from their
 * conversation with themselves, where taking the controls saves the login
 * into that session (and asks "shared with the whole team" on the team
 * session). Done resumes the waiting run once their login is there, and the
 * session's other agents find it too.
 *
 * The card machinery is one-shot, so the card's one action is Done; the
 * doorway to the browser is the card's own link, not a second action. The
 * run releases its browsers before it parks: nothing is metered while the
 * person takes their time, and the session's one live browser is free for
 * them. The card has no expiry for the same reason: the run waits for Done
 * or for somebody to cancel it, and cancelling the run cancels the card. An
 * expiry would freeze the card while leaving its run parked on it.
 */

export type LoginRequestOutcome = {
  output: string
  success: boolean
  cardId?: string
}

export const requestBrowserLogin = async (
  deps: CloudBrowserDeps,
  context: BuiltinToolRuntimeContext & {
    agentIdentity?: { visibility: 'team' | 'private'; ownerUserId: string | null }
  },
  args: { reason: string; service: string; session: 'personal' | 'team' | null; sites?: z.infer<typeof LoginSitesSchema> },
): Promise<LoginRequestOutcome> => {
  const runContext = context.runContext
  if (!runContext) {
    return { output: 'Unable to resolve the current conversation.', success: false }
  }
  // Only the person who asked can sign in; an unattended run has nobody to
  // ask, and asking the room would invite the wrong person.
  const requesterId = context.run.originatingUserId ?? context.run.principalUserId ?? null
  if (!requesterId) {
    return {
      output: 'Nobody is available to sign in — this run was not started by a person. '
        + 'Use a throwaway browser for public pages instead.',
      success: false,
    }
  }

  // The conversation's team is its project's; the run's selected team is not asked.
  const choice = await chooseRunBrowserSession(context, args.session)
  if ('refused' in choice) {
    return {
      output: choice.refused === 'no_team'
        ? 'This conversation is not in a team, so it has no browser a sign-in could be saved in.'
        : 'A personal browser is signed in only from the person’s private conversation with their '
          + 'personal agent or a global agent. Ask for session "team" here.',
      success: false,
    }
  }
  if (choice.kind === 'private') {
    return { output: 'A private browser keeps no sign-in. Ask for session "personal" or "team".', success: false }
  }
  if (choice.kind === 'personal' && choice.userId !== requesterId) {
    return { output: 'Only the person whose browser this is can sign it in.', success: false }
  }
  if (choice.kind === 'team' && !(await hasBrowserCloudTeamAuthority(context.prisma, {
    organizationId: context.channel.organizationId,
    teamId: choice.teamId,
    userId: requesterId,
    ...(context.actorContext.actionContext.uoaIdentity
      ? { uoaIdentity: context.actorContext.actionContext.uoaIdentity } : {}),
  }))) {
    return { output: 'Only a member of this team can sign in its team browser.', success: false }
  }
  const sites = await resolveLoginSites(deps, {
    runId: context.run.id, session: choice.kind, sites: args.sites ?? [],
  })
  if (!sites) return { output: 'Name only your own open tabs in sites, with a web page open in each.', success: false }
  const browser = await ensureAgentBrowser(deps, {
    organizationId: context.channel.organizationId,
    teamId: choice.teamId,
    principalUserId: choice.kind === 'personal' ? requesterId : null,
  })

  // Release before parking: a session nobody drives still bills, and the
  // person's own browser needs the session's one live browser.
  const live = await deps.prisma.cloudBrowserSession.findMany({
    where: { runId: context.run.id, status: { in: ['allocating', 'active', 'releasing'] } },
    select: { id: true },
  })
  for (const row of live) releaseCdp(row.id)
  await releaseSessionsForRun(deps, { runId: context.run.id, releasedBy: 'login_handoff' })

  const service = args.service.trim().slice(0, 80)
  const where = choice.kind === 'personal' ? 'your personal browser' : 'the team browser'
  const card: AgentCardSpec = {
    schemaVersion: 1,
    title: `Sign in to ${service}`,
    subtitle: args.reason.trim().slice(0, 200),
    blocks: [{
      type: 'text',
      // The card itself adds how to sign in and who the login is shared with,
      // in the reader's language; this line only names what is needed.
      markdown: `This needs a sign-in to ${service} in ${where}.`,
    }],
    actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }],
  }
  const created = await postAgentCard(context, runContext, {
    browserLogin: { agentBrowserId: browser.id, mode: 'session', service, session: choice.kind, sites },
    card,
    expiresAt: null,
    respondentUserIds: [requesterId],
  })

  return {
    cardId: created.cardId,
    output: `Asked for a sign-in to ${service} in the ${choice.kind} browser. Waiting for them to finish. `
      + `When you continue, open the browser again with browser_open (session "${choice.kind}"): `
      + `the sign-in is saved there (browser session ${browser.id}, for an outcome job access block). `
      + 'A service-issued API key needs a separate vault_secret card.',
    success: true,
  }
}
