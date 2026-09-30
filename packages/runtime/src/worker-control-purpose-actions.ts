import { createHash } from 'node:crypto'

import { createProductWebhookKeyFingerprint, getAuthControl, getDescriptors,
  TeamScopeError, type AdmittedAuthControl } from '@nessie/db'
import { z } from 'zod'

import { SYSTEM_TOOL_DEFINITIONS } from './builtin-tools.js'
import type { FixedWorkerControlPurpose, WorkerControlTickProof } from './worker-control-purpose.js'

const hex = z.string().regex(/^[0-9a-f]{64}$/)
const originalProof = z.object({ receiptId: z.string().uuid(), fence: hex, nonce: hex,
  workerBootId: z.string().uuid(), workerBootToken: hex, tickKind: z.string() }).strict()
const completion = z.object({ completed: z.literal(true) }).strict()
const tickKinds: Readonly<Record<FixedWorkerControlPurpose, string>> = Object.freeze({
  membershipDomainRevalidate: 'membership_domain_revalidate',
  membershipReconciliationResume: 'membership_reconciliation_resume',
  deepSignalKeySeparation: 'deepsignal_key_separation',
  coreCodeDescriptorSeed: 'core_code_descriptor_seed',
  registrySync: 'registry_sync',
})

const descriptorManifestDigest = (): string => createHash('sha256').update(JSON.stringify(
  SYSTEM_TOOL_DEFINITIONS.map(({ id, summary, description, label, category, parameters, safe }) =>
    ({ id, summary, description, label, category, parameters, safe })),
)).digest('hex')

/** Private implementation seam. Only the genuine runtime supplies its original boot and current tick. */
export const runWorkerControlPurposeActions = async (
  cap: AdmittedAuthControl,
  proof: WorkerControlTickProof,
  purpose: FixedWorkerControlPurpose,
  acquireOriginalBootControl: () => Promise<AdmittedAuthControl>,
): Promise<void> => {
  const original = originalProof.parse(proof)
  if (!Object.hasOwn(tickKinds, purpose) || original.tickKind !== tickKinds[purpose]
    || cap.kind !== 'worker_boot' || cap.issuerId !== 'dispatch' || cap.authorityRef !== original.workerBootId
    || cap.evidenceDigest !== createHash('sha256').update(original.workerBootToken).digest('hex')) {
    throw new TeamScopeError('The original fixed control purpose is required.')
  }
  const auth = getAuthControl()
  const descriptors = getDescriptors()
  let result: unknown
  switch (purpose) {
    case 'membershipDomainRevalidate':
      result = await auth.beginPurposeCapability(cap, { ...original, purpose: 'worker_membership_domain_revalidate' })
      break
    case 'membershipReconciliationResume':
      result = await auth.beginPurposeCapability(cap, { ...original, purpose: 'worker_membership_reconciliation_resume' })
      break
    case 'deepSignalKeySeparation': {
      const mode = process.env.NESSIE_MODE
      const appKey = process.env.DEEPSIGNAL_MCP_APP_KEY
      const disabled = appKey === undefined || appKey === ''
      if ((disabled && mode !== 'local') || (!disabled && appKey !== appKey.trim())) {
        throw new TeamScopeError('The deployment DeepSignal configuration is unavailable.')
      }
      const comparison = disabled ? undefined : await createProductWebhookKeyFingerprint(appKey)
      const current = await acquireOriginalBootControl()
      if (current.authorityRef !== cap.authorityRef || current.principalId !== cap.principalId
        || current.authorityFence !== cap.authorityFence || current.evidenceDigest !== cap.evidenceDigest
        || current.kind !== cap.kind || current.issuerId !== cap.issuerId
        || process.env.NESSIE_MODE !== mode || process.env.DEEPSIGNAL_MCP_APP_KEY !== appKey) throw new TeamScopeError()
      result = await auth.beginPurposeCapability(current, comparison
        ? { ...original, purpose: 'worker_deepsignal_key_separation',
            comparisonKeyVersion: comparison.comparisonKeyVersion, appKeyFingerprint: comparison.fingerprint }
        : { ...original, purpose: 'worker_deepsignal_disabled_configuration' })
      break
    }
    case 'coreCodeDescriptorSeed':
      result = await descriptors.syncCodeDescriptors(cap, { ...original, purpose: 'worker_code_descriptor_seed',
        manifestVersion: 'nessie.core-code-tools.v1', manifestDigest: descriptorManifestDigest() })
      break
    case 'registrySync':
      // The actual pinned public importer and its fixed lease are a prerequisite;
      // a cadence/claim-only response never counts as a completed registry sync.
      throw new TeamScopeError('The original public registry importer is not installed.')
  }
  // Missing source capture, an uninstalled manifest, and an incomplete registry
  // import refuse here. No accounting receipt can stand in for the real action.
  completion.parse(result)
}
