import { createHash } from 'node:crypto'
import { createAuthControlAdmitter, getAuthControl, getDispatchControl, getPrismaClient,
  parseOriginalBrowserTeardownIntent, readOriginalBrowserTeardownTarget, TeamScopeError } from '@nessie/db'
import { isAdminRole } from '@nessie/schemas'
import { z } from 'zod'

import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, type EncryptionKeyRing } from './secret-crypto.js'
import { withTeamAuthority, withoutTeamAuthority } from './team-authority-context.js'
import { createTeamSessionAdmitter, TeamAuthorityRecordSchema } from './team-admission.js'
import { assertGenuineControlRuntime } from './worker-control-purpose.js'
import { consumeOriginalSweep } from './worker-sweep-authority.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'
import type { UoaOrgRequestDeps } from './uoa-org-request.js'

type ProviderStopInput = Readonly<{
  apiKey: string; projectId: string | null; sessionId: string
  recheck: () => Promise<void>
}>
export type OriginalBrowserTeardownOptions = Readonly<{
  keyRing: EncryptionKeyRing
  /** Network adapter only: called outside all human and sweep content contexts. */
  prepareProviderStop: (input: ProviderStopInput) => (() => Promise<void>) | Promise<() => Promise<void>>
  directoryDeps?: Pick<UoaOrgRequestDeps, 'fetchImpl' | 'resolveHost'>
}>
const changed = z.object({ changed: z.boolean() }).strict()
const keyBundle = z.object({ accessToken: z.string().min(1).max(65536) }).passthrough()
const roleClass = (role: string | null): string | null => role && isAdminRole(role) ? 'admin' : role

/** The only selector is the genuine current temporary-login sweep's original native target. */
export const createOriginalBrowserTeardownService = (
  runtime: WorkerDispatchRuntime, options: OriginalBrowserTeardownOptions,
) => {
  assertGenuineControlRuntime(runtime)
  const dispatch = getDispatchControl(), auth = getAuthControl()
  return Object.freeze({ stopExpiredPersonalLogin: () => consumeOriginalSweep(runtime, 'api_agent_card_expiry',
    async (originalControl, proof) => {
      const intent = parseOriginalBrowserTeardownIntent(
        await dispatch.prepareOriginalBrowserTeardown(originalControl, { ...proof }),
      )
      const retained = Object.freeze({ ...proof, ...intent })
      // This closure retains identifiers, never a positive grant. Every fixed
      // command independently validates the original native receipt/BOOT/clocks.
      const sweep = createAuthControlAdmitter({ verify: async (opaque) => {
        if (opaque !== retained) throw new TeamScopeError()
        assertGenuineControlRuntime(runtime)
        return { ...originalControl, expiresAt: Date.now() + 30_000 }
      } })
      const probe = createAuthControlAdmitter({ verify: async (opaque) => {
        if (opaque !== retained) throw new TeamScopeError()
        assertGenuineControlRuntime(runtime)
        return { kind: 'credential_bearer', issuerId: 'nessie.browser.teardown.v1',
          evidenceDigest: createHash('sha256').update(intent.intentFence).digest('hex'), expiresAt: Date.now() + 30_000 }
      } })
      const human = createTeamSessionAdmitter<typeof retained>({ ...options.directoryDeps,
        resolveAuthority: async (source) => TeamAuthorityRecordSchema.parse(
          await auth.admitOriginalBrowserTeardown(await probe.admit(source), { ...source }),
        ),
        confirmLiveAuthority: async (source, _record, _identity, _role, _expiry, control) =>
          await dispatch.confirmOriginalBrowserTeardownAdmission(control, { ...source }) === true,
      })
      const originalHuman = await withoutTeamAuthority(() => human.authorize(retained))
      let readAuthority = originalHuman
      const recheck = async (): Promise<void> => {
        const current = await withoutTeamAuthority(originalHuman.refresh)
        if (roleClass(current.organizationRole) !== roleClass(originalHuman.organizationRole)
          || roleClass(current.teamRole) !== roleClass(originalHuman.teamRole)) throw new TeamScopeError()
        if (await dispatch.assertOriginalBrowserTeardown(await sweep.admit(retained), { ...retained }) !== true) {
          throw new TeamScopeError()
        }
        readAuthority = current
      }
      await recheck()
      // Capture exactly this private original key and provider handle before
      // reduction. No callback or returned object receives human read authority.
      const provider = await withoutTeamAuthority(() => withTeamAuthority(readAuthority, async () =>
        getPrismaClient().$transaction(async (tx) => {
          const target = await readOriginalBrowserTeardownTarget(tx, intent)
          if (!target.credentialRef.startsWith('secret_browserbase_')) throw new TeamScopeError()
          const secret = await tx.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: target.credentialRef } })
          if (secret.credentialMintId !== target.credentialMintId || secret.credentialEpoch !== target.credentialEpoch
            || secret.ownerUserId !== originalHuman.scope.principalId) throw new TeamScopeError()
          const opened = decryptWithKeyRing(options.keyRing, AT_REST_SECRET_PURPOSE.browserConnection, secret)
          return Object.freeze({ apiKey: keyBundle.parse(JSON.parse(opened.plaintext)).accessToken,
            projectId: target.providerProjectId, sessionId: target.providerSessionId, recheck })
        })))
      await recheck()
      const stop = await withoutTeamAuthority(() => options.prepareProviderStop(provider))
      await recheck()
      const reduction = changed.parse(await dispatch.reduceOriginalBrowserTeardown(
        await sweep.admit(retained), { ...retained },
      ))
      await recheck()
      let stopped = false, failure: unknown
      try { await withoutTeamAuthority(stop); stopped = true } catch (error) { failure = error }
      await recheck()
      const completion = changed.parse(await dispatch.completeOriginalBrowserTeardown(
        await sweep.admit(retained), { ...retained, outcome: stopped ? 'stopped' : 'deferred' },
      ))
      if (!stopped) throw failure
      return Object.freeze({ changed: reduction.changed || completion.changed })
    }) })
}
