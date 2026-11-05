import { createHash } from 'node:crypto'

const referenceDigest = value => value == null ? null
  : createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Presence and fingerprints are review evidence, never proof of current admission. */
const containsReference = (value, subject) => typeof value === 'string' ? value === subject
  : Array.isArray(value) ? value.some(item => containsReference(item, subject))
    : value !== null && typeof value === 'object'
      ? Object.values(value).some(item => containsReference(item, subject)) : false

export const inventoryUoaSavedAuthorities = async (db, organizationIds, options = {}) => {
  const organizationId = { in: organizationIds }
  const sources = [
    ['run', 'run', { thread: { channel: { organizationId } } }, 'authorizationOrigin'],
    ['personal_binding', 'agentLocalInferenceBinding', { organizationId }, 'preparedEditorUoaIdentity'],
    ['board_epoch', 'boardSourceAuthorityEpoch', { organizationId }, 'authorizerOrigin'],
    ['dashboard_epoch', 'dashboardSourceAuthorityEpoch', { organizationId }, 'authorizerOrigin'],
    ['deepcrm_sync', 'productTeamEnablement', { organizationId, productSlug: 'deep-crm' },
      'metadata', ['sync', 'identity', 'authorizerOrigin']],
    ['deepwater_run', 'productIntegrationRun', { organizationId, productSlug: 'deep-water' }, 'authorityActorContext'],
    ['deepwater_action_job', 'queueJob', { topic: 'deep_water.brief.action',
      OR: organizationIds.map(id => ({ payload: { path: ['organizationId'], equals: id } })),
    }, 'payload', ['sourceActor']],
    ['outcome_approval', 'outcomeJobSetupRevision', { job: { organizationId } }, 'approvedActorContext'],
    ['comms_account', 'commsConnection', { organizationId }, 'authorizationOrigin'],
    ['mailbox', 'mailboxConnection', { organizationId }, 'authorizationOrigin'],
    ['endpoint_monitor', 'commsEndpoint', { organizationId, monitorUserId: { not: null } },
      'monitorAuthorizationOrigin'],
    ['endpoint_grant', 'commsEndpointAgentAccess', { organizationId }, 'authorizationOrigin'],
    ['service_grant', 'commsEndpointService', { organizationId }, 'authorizationOrigin'],
    ['question_release', 'commsQuestion', { conversation: { organizationId } }, 'answerAuthorizationOrigin'],
    ['newsletter_epoch', 'newsletterSendAuthorityEpoch', { organizationId }, 'actorContext'],
    ['newsletter_send', 'newsletterCampaign', { organizationId }, 'sendActorContext'],
    ['newsletter_publication', 'newsletterCampaign', { organizationId }, 'sendContext'],
    ['newsletter_preference', 'newsletterSubscriberAlertPreference', { organizationId }, 'actorContext'],
    ['message_disclosure', 'disclosureGrant', { organizationId }, 'grantActorContext'],
    ['scope_disclosure', 'scopeDisclosureGrant', { organizationId }, 'grantActorContext'],
    ['native_binding', 'executorBinding', { executor: { organizationId } }, 'humanAuthority'],
    ['native_retained_source', 'executorCodingSessionSource', { executor: { organizationId } }, 'humanAuthority'],
  ]
  const groups = await Promise.all(sources.map(async ([kind, delegate, where, field, nestedPath]) => {
    const rows = await db[delegate].findMany({ where,
      select: { id: true, [field]: true,
        ...(kind === 'native_binding' ? { codingSessionOwnerKey: true } : {}),
        ...(kind === 'native_retained_source' ? { withdrawnAt: true } : {}),
      }, orderBy: { id: 'asc' } })
    return rows.map(row => {
      const reference = nestedPath ? nestedPath.reduce((value, key) => value?.[key], row[field]) ?? null : row[field]
      return { kind, id: row.id, originalReferencePresent: reference != null,
        referenceDigest: referenceDigest(reference),
        ...(options.referencedTeamId ? { referencesTeam: containsReference(reference, options.referencedTeamId) } : {}),
        ...(kind === 'native_binding' ? { capturedNamespacePresent: row.codingSessionOwnerKey != null } : {}),
        ...(kind === 'native_retained_source' ? { withdrawn: row.withdrawnAt != null } : {}),
      }
    })
  }))
  return groups.flat().sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
}
