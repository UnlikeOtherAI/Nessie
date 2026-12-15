import type { CloudBrowserBilling, CloudBrowserPayer } from '../src/billing.js'
import {
  openCloudBrowserSession,
  type CloudBrowserDeps,
  type OpenSessionInput,
} from '../src/session-lifecycle.js'
import { resumeAgentBrowser, type ResumeAgentBrowserInput } from '../src/resume.js'

/** Synthetic funding for existing content/control tests. Financial delivery has
 * its own stateful provider/ledger fixture in paid-browser-fixture.ts. */
export const testBrowserBilling: CloudBrowserBilling = {
  reserve: async (input) => ({ reservationId: `fixture-${input.dispatchId}`, state: 'reserved' }),
  claim: async () => true,
  releaseUncreated: async () => undefined,
  settle: async () => 'settled',
}

export const testBrowserPayer = (
  userId: string,
  organizationId: string,
  teamId: string,
): CloudBrowserPayer => ({
  userId,
  uoaIdentity: {
    subject: `uoa-${userId}`,
    organizationId: `uoa-${organizationId}`,
    teamId: `uoa-${teamId}`,
    tokenVersion: 0,
  },
})

export const openFundedTestBrowser = async (deps: CloudBrowserDeps, input: OpenSessionInput) => {
  const thread = await deps.prisma.thread.findUniqueOrThrow({
    where: { id: input.threadId },
    select: { channel: { select: { teamId: true } } },
  })
  const teamId = input.teamId ?? thread.channel.teamId
  if (!teamId) throw new Error('Test browser needs an explicit selected team')
  const owner =
    input.requestedByUserId ??
    (
      await deps.prisma.organizationMember.findFirstOrThrow({
        where: { organizationId: input.organizationId, role: 'owner' },
        select: { userId: true },
      })
    ).userId
  return openCloudBrowserSession(
    { ...deps, billing: testBrowserBilling },
    {
      ...input,
      teamId,
      billingPayer: testBrowserPayer(owner, input.organizationId, teamId),
    },
  )
}

export const resumeFundedTestBrowser = (deps: CloudBrowserDeps, input: ResumeAgentBrowserInput) =>
  resumeAgentBrowser(
    { ...deps, billing: testBrowserBilling },
    { ...input, billingPayer: testBrowserPayer(input.userId, input.organizationId, input.teamId) },
  )
