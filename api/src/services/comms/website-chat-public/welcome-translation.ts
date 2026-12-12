import { createHash, randomUUID } from 'node:crypto'

import type { ModelConfig } from '@nessie/config'
import { OPERATION_RECEIPT_SCOPE, websiteChatWelcomeClaimOperationKey } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { WebsiteChatAppearanceSchema, WebsiteChatLimitsSchema } from '@nessie/schemas'
import {
  createUoaHumanAdmission, prepareActorHumanAuthority, consumeActorHumanAuthority,
  type HumanAuthorityAdmission,
  type LedgerAttribution,
  type LedgerIdentityService,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, UoaSessionIdentitySchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createModelClient } from '@nessie/runtime'
import type { RateLimiter } from '../../rate-limit.js'

import { resolveTranslationModel, sendableTranslationPolicy, translateCommsText } from '../translation.js'
import { lockWebsiteChatEndpoint } from '../website-chat/widget-record.js'
import { countWelcomeTranslation } from './limits.js'
import { loadPublicWidget, type PublicWidget } from './widget.js'
import { websiteChatHostAllowed } from './origin.js'

const CLAIM_TTL_MS = 120_000
const CLAIM_FOLLOW_WAIT_MS = 5_000
const WAIT_INTERVAL_MS = 100
const translatedWelcomeLimit = 12_000

export const canonicalWebsiteChatLocale = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 64 || !value.trim()) return null
  try {
    const canonical = Intl.getCanonicalLocales(value.trim())[0]
    return canonical ? new Intl.Locale(canonical).baseName : null
  } catch {
    return null
  }
}

type WelcomeKey = {
  endpointId: string
  welcomeRevision: number
  sourceHash: string
  targetLanguage: string
  provider: string
  model: string
  policyRevision: number
}

type PublisherAuthorization = {
  attribution: LedgerAttribution
  bound: boolean
  actorContext: AuthorizedActionContext
}

type TranslationInput = {
  ip: string
  key: string
  locale: string
  origin: string
  endpointId: string
  modelConfig?: ModelConfig
  ledgerIdentity?: LedgerIdentityService | null
  logger: { warn: (bindings: unknown, message: string) => void }
  createClient?: typeof createModelClient
  humanAuthority?: HumanAuthorityAdmission
  authorityDeps?: ResolveLiveEntitlementsDeps
}

type CurrentWelcome = {
  widget: PublicWidget
  source: string
  sourceHash: string
  key: WelcomeKey
}

type AuthorizedWelcome = CurrentWelcome & {
  attribution: LedgerAttribution
  publisher: PublisherAuthorization
}

const sourceHash = (source: string): string => createHash('sha256').update(source).digest('hex')

const withinOrigin = (widget: PublicWidget, origin: string): boolean => {
  try {
    return websiteChatHostAllowed(new URL(origin).hostname, widget.limits.allowedDomains)
  } catch {
    return false
  }
}

const authorizePublisher = async (
  prisma: PrismaClient,
  widget: PublicWidget,
  deps: ResolveLiveEntitlementsDeps | undefined,
  humanAuthority?: HumanAuthorityAdmission,
): Promise<PublisherAuthorization | null> => {
  const userId = widget.welcomePublisherUserId
  if (!userId) return null
  const [organization, team, grant] = await Promise.all([
    prisma.organization.findUnique({ where: { id: widget.organizationId }, select: { externalOrgId: true } }),
    prisma.team.findFirst({ where: { id: widget.teamId, project: { organizationId: widget.organizationId } },
      select: { id: true, externalOrgId: true, externalTeamId: true } }),
    prisma.commsEndpointGrant.findFirst({
      where: { endpointId: widget.endpointId, userId, role: 'manager' }, select: { id: true },
    }),
  ])
  if (!organization || !team || !grant) return null

  const proof = UoaSessionIdentitySchema.safeParse(widget.welcomePublisherUoaIdentity)
  if (organization.externalOrgId && !proof.success) return null
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user' },
    tenant: { organizationId: widget.organizationId, teamId: widget.teamId }, actionContext: {
      requestId: randomUUID(), purpose: 'website.welcome.translate',
      ...(proof.success ? { uoaIdentity: proof.data } : {}) } })
  const prepared = await prepareActorHumanAuthority(humanAuthority ?? createUoaHumanAdmission(prisma, deps), actor)
  const decision = prepared.decision
  if (decision.status !== 'allowed' || !prepared.actorContext) return null

  if (decision.entitlements.kind === 'local') {
    if (organization.externalOrgId || team.externalOrgId || team.externalTeamId) return null
    const membership = await prisma.teamMember.findFirst({
      where: { teamId: widget.teamId, userId }, select: { id: true },
    })
    if (!membership) return null
    return {
      bound: false,
      actorContext: prepared.actorContext,
      attribution: {
        actorId: userId, actorType: 'user', organizationId: widget.organizationId,
        teamId: widget.teamId, userId, requestId: randomUUID(), systemComponent: 'clients-translation',
      },
    }
  }

  if (!organization.externalOrgId || team.externalOrgId !== organization.externalOrgId
    || !team.externalTeamId || !decision.entitlements.teamIds.includes(widget.teamId)) return null
  if (!proof.success) return null
  const uoaIdentity = proof.data

  return {
    bound: true,
    actorContext: prepared.actorContext,
    attribution: {
      actorId: userId, actorType: 'user', organizationId: widget.organizationId,
      teamId: widget.teamId, userId, requestId: randomUUID(), systemComponent: 'clients-translation',
      uoaIdentity,
    },
  }
}

const readCurrentWelcome = async (
  prisma: PrismaClient,
  input: TranslationInput,
): Promise<CurrentWelcome | null> => {
  const widget = await loadPublicWidget(prisma, input.key)
  if (!widget || widget.endpointId !== input.endpointId || !withinOrigin(widget, input.origin)) return null
  const source = widget.appearance.welcome
  if (!source.trim()) return null
  if (!input.modelConfig) return null
  const policy = await resolveTranslationModel(prisma, { config: input.modelConfig, teamId: widget.teamId })
  if (typeof policy === 'string') return null
  return {
    widget,
    source,
    sourceHash: sourceHash(source),
    key: {
      endpointId: widget.endpointId,
      welcomeRevision: widget.welcomeRevision,
      sourceHash: sourceHash(source),
      targetLanguage: input.locale,
      provider: policy.provider,
      model: policy.model,
      policyRevision: policy.revision,
    },
  }
}

const authorizeWelcome = async (
  prisma: PrismaClient,
  input: TranslationInput,
  current: CurrentWelcome,
): Promise<AuthorizedWelcome | null> => {
  const publisher = await authorizePublisher(prisma, current.widget, input.authorityDeps, input.humanAuthority)
  return publisher ? { ...current, attribution: publisher.attribution, publisher } : null
}

const sameWelcomeKey = (left: WelcomeKey, right: WelcomeKey): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

type StoredWelcomeTranslation = {
  welcomeRevision: number
  sourceHash: string
  targetLanguage: string
  provider: string
  model: string
  policyRevision: number
  translatedText: string
}

const readWelcomeTranslations = (value: unknown): StoredWelcomeTranslation[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredWelcomeTranslation =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).welcomeRevision === 'number'
      && typeof (entry as Record<string, unknown>).sourceHash === 'string'
      && typeof (entry as Record<string, unknown>).targetLanguage === 'string'
      && typeof (entry as Record<string, unknown>).provider === 'string'
      && typeof (entry as Record<string, unknown>).model === 'string'
      && typeof (entry as Record<string, unknown>).policyRevision === 'number'
      && typeof (entry as Record<string, unknown>).translatedText === 'string')
    : []

const matchesWelcomeKey = (entry: StoredWelcomeTranslation, key: WelcomeKey): boolean =>
  entry.welcomeRevision === key.welcomeRevision
  && entry.sourceHash === key.sourceHash
  && entry.targetLanguage === key.targetLanguage
  && entry.provider === key.provider
  && entry.model === key.model
  && entry.policyRevision === key.policyRevision

const readCached = async (prisma: PrismaClient, key: WelcomeKey): Promise<string | null> => {
  const widget = await prisma.commsWebsiteChatWidget.findUnique({
    where: { endpointId: key.endpointId },
    select: { welcomeTranslations: true },
  })
  return readWelcomeTranslations(widget?.welcomeTranslations).find((entry) => matchesWelcomeKey(entry, key))?.translatedText ?? null
}

const acquireClaim = async (prisma: PrismaClient, key: WelcomeKey, token: string, now: Date): Promise<boolean> => {
  const expiresAt = new Date(now.getTime() + CLAIM_TTL_MS)
  const operationKey = websiteChatWelcomeClaimOperationKey(key)
  const payload = JSON.stringify({
    welcomeRevision: key.welcomeRevision,
    sourceHash: key.sourceHash,
    targetLanguage: key.targetLanguage,
    provider: key.provider,
    model: key.model,
    policyRevision: key.policyRevision,
  })
  const rows = await prisma.$transaction(async (tx) => {
    await tx.operationReceipt.deleteMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
        scopeId: key.endpointId,
        expiresAt: { lte: now },
      },
    })
    return tx.$queryRaw<Array<{ input_hash: string | null }>>`
      INSERT INTO operation_receipts
        (scope_kind, scope_id, operation_key, input_hash, payload, expires_at)
      VALUES
        (${OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM}, ${key.endpointId}, ${operationKey},
         ${token}, ${payload}::jsonb, ${expiresAt})
      ON CONFLICT (scope_kind, scope_id, operation_key)
      DO UPDATE SET input_hash = EXCLUDED.input_hash, expires_at = EXCLUDED.expires_at, updated_at = now()
      WHERE operation_receipts.expires_at <= ${now}
      RETURNING input_hash
    `
  })
  return rows.some((row) => row.input_hash === token)
}

const releaseClaim = (prisma: PrismaClient, key: WelcomeKey, token: string): Promise<{ count: number }> =>
  prisma.operationReceipt.deleteMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
      scopeId: key.endpointId,
      operationKey: websiteChatWelcomeClaimOperationKey(key),
      inputHash: token,
    },
  })

const cacheStillCurrent = async (
  tx: Prisma.TransactionClient,
  input: TranslationInput,
  context: AuthorizedWelcome,
  token: string,
): Promise<boolean> => {
  await lockWebsiteChatEndpoint(tx, input.endpointId)
  const [endpoint, widget, policy, grant, claim, organization, team, membership] = await Promise.all([
    tx.commsEndpoint.findUnique({ where: { id: input.endpointId }, select: {
      provider: true, status: true, organizationId: true, teamId: true,
    } }),
    tx.commsWebsiteChatWidget.findUnique({ where: { endpointId: input.endpointId },
      select: { key: true, organizationId: true, teamId: true, welcomeRevision: true,
        welcomePublisherUserId: true, welcomePublisherUoaIdentity: true, appearance: true, limits: true } }),
    input.modelConfig ? resolveTranslationModel(tx, { config: input.modelConfig, teamId: context.widget.teamId })
      : Promise.resolve('disabled' as const),
    tx.commsEndpointGrant.findFirst({ where: { endpointId: input.endpointId,
      userId: context.widget.welcomePublisherUserId ?? '', role: 'manager' }, select: { id: true } }),
    tx.operationReceipt.findFirst({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
        scopeId: context.key.endpointId,
        operationKey: websiteChatWelcomeClaimOperationKey(context.key),
        inputHash: token,
      },
      select: { operationKey: true },
    }),
    tx.organization.findUnique({ where: { id: context.widget.organizationId }, select: { externalOrgId: true } }),
    tx.team.findUnique({ where: { id: context.widget.teamId },
      select: { externalOrgId: true, externalTeamId: true } }),
    !context.publisher.bound && context.widget.welcomePublisherUserId
      ? tx.teamMember.findFirst({ where: { teamId: context.widget.teamId,
        userId: context.widget.welcomePublisherUserId }, select: { id: true } })
      : Promise.resolve(null),
  ])
  if (!endpoint || endpoint.provider !== 'web' || endpoint.status !== 'active' || !widget
    || endpoint.organizationId !== widget.organizationId || endpoint.teamId !== widget.teamId
    || widget.key !== input.key || widget.organizationId !== context.widget.organizationId
    || widget.teamId !== context.widget.teamId || widget.welcomeRevision !== context.key.welcomeRevision
    || widget.welcomePublisherUserId !== context.widget.welcomePublisherUserId || !grant || !claim
    || typeof policy === 'string' || policy.provider !== context.key.provider || policy.model !== context.key.model
    || policy.revision !== context.key.policyRevision || !organization || !team) return false
  if (context.publisher.bound) {
    const authority = await consumeActorHumanAuthority(tx as PrismaClient, context.publisher.actorContext)
    if (authority.status !== 'allowed' || !organization.externalOrgId
      || team.externalOrgId !== organization.externalOrgId || !team.externalTeamId
      || JSON.stringify(widget.welcomePublisherUoaIdentity)
        !== JSON.stringify(context.widget.welcomePublisherUoaIdentity)) return false
  } else if (organization.externalOrgId || team.externalOrgId || team.externalTeamId || !membership) {
    return false
  }
  const appearance = WebsiteChatAppearanceSchema.parse(widget.appearance)
  return sourceHash(appearance.welcome) === context.key.sourceHash
    && websiteChatHostAllowed(
      new URL(input.origin).hostname,
      WebsiteChatLimitsSchema.parse(widget.limits).allowedDomains,
    )
}

const publishIfCurrent = async (
  prisma: PrismaClient,
  input: TranslationInput,
  context: AuthorizedWelcome,
  token: string,
  translatedText: string,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  if (!await cacheStillCurrent(tx, input, context, token)) return false
  const consumed = await tx.operationReceipt.deleteMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
      scopeId: context.key.endpointId,
      operationKey: websiteChatWelcomeClaimOperationKey(context.key),
      inputHash: token,
      expiresAt: { gt: new Date() },
    },
  })
  if (consumed.count !== 1) return false
  const current = await tx.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: context.key.endpointId },
    select: { welcomeTranslations: true },
  })
  const existing = readWelcomeTranslations(current.welcomeTranslations)
  if (!existing.some((entry) => matchesWelcomeKey(entry, context.key))) {
    const next: StoredWelcomeTranslation = {
      welcomeRevision: context.key.welcomeRevision,
      sourceHash: context.key.sourceHash,
      targetLanguage: context.key.targetLanguage,
      provider: context.key.provider,
      model: context.key.model,
      policyRevision: context.key.policyRevision,
      translatedText,
    }
    await tx.commsWebsiteChatWidget.update({
      where: { endpointId: context.key.endpointId },
      data: { welcomeTranslations: [...existing, next] as unknown as Prisma.InputJsonValue },
    })
  }
  return true
})

/** Cache visitor-language welcome text only after current publisher, team, model and widget checks. */
export const translateWebsiteChatWelcome = async (
  prisma: PrismaClient,
  input: TranslationInput & { rateLimiter: Pick<RateLimiter, 'check'> },
): Promise<{ welcome: string; welcomeRevision: number; sourceHash: string } | null> => {
  const locale = canonicalWebsiteChatLocale(input.locale)
  if (!locale) return null
  const request = { ...input, locale }
  let context: CurrentWelcome | null
  try {
    context = await readCurrentWelcome(prisma, request)
  } catch (error) {
    input.logger.warn({ err: error }, 'website chat welcome translation authority check failed')
    return null
  }
  if (!context) return null
  const cached = await readCached(prisma, context.key)
  if (cached) return { welcome: cached, welcomeRevision: context.key.welcomeRevision, sourceHash: context.sourceHash }

  if (!input.modelConfig) return null
  const rate = await countWelcomeTranslation(input.rateLimiter, {
    endpointId: input.endpointId, ip: input.ip,
  })
  if (rate.limited) return null

  let authorized: AuthorizedWelcome | null
  try {
    authorized = await authorizeWelcome(prisma, request, context)
  } catch (error) {
    input.logger.warn({ err: error }, 'website chat welcome publisher check failed')
    return null
  }
  if (!authorized) return null

  const token = randomUUID()
  if (!await acquireClaim(prisma, authorized.key, token, new Date())) {
    const deadline = Date.now() + CLAIM_FOLLOW_WAIT_MS
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, WAIT_INTERVAL_MS))
      try {
        const latest = await readCurrentWelcome(prisma, request)
        if (!latest || !sameWelcomeKey(latest.key, authorized.key)) return null
        const winner = await readCached(prisma, latest.key)
        if (winner) return {
          welcome: winner, welcomeRevision: latest.key.welcomeRevision, sourceHash: latest.sourceHash,
        }
      } catch (error) {
        input.logger.warn({ err: error }, 'website chat welcome cache wait failed')
        return null
      }
    }
    return null
  }

  try {
    const latest = await readCurrentWelcome(prisma, request)
    if (!latest || !sameWelcomeKey(latest.key, authorized.key)) return null
    const cacheAfterClaim = await readCached(prisma, latest.key)
    if (cacheAfterClaim) return {
      welcome: cacheAfterClaim,
      welcomeRevision: latest.key.welcomeRevision,
      sourceHash: latest.sourceHash,
    }
    const afterClaim = await authorizeWelcome(prisma, request, latest)
    if (!afterClaim) return null
    const policy = await sendableTranslationPolicy(prisma, context.widget.teamId, input.modelConfig)
    if (policy.provider !== latest.key.provider || policy.model !== latest.key.model
      || policy.revision !== latest.key.policyRevision) return null
    const translated = await translateCommsText({
      attribution: afterClaim.attribution,
      config: input.modelConfig,
      createClient: input.createClient,
      effort: policy.effort,
      ledgerIdentity: input.ledgerIdentity ?? null,
      logger: input.logger,
      model: policy.model,
      prisma,
      provider: policy.provider,
      sourceText: latest.source,
      targetLanguage: locale,
      teamId: context.widget.teamId,
    })
    if (translated.translatedText.length > translatedWelcomeLimit) return null
    const currentBeforePublish = await readCurrentWelcome(prisma, request)
    if (!currentBeforePublish || !sameWelcomeKey(currentBeforePublish.key, authorized.key)) return null
    const beforePublish = await authorizeWelcome(prisma, request, currentBeforePublish)
    if (!beforePublish || !sameWelcomeKey(beforePublish.key, authorized.key)) return null
    if (!await publishIfCurrent(prisma, request, beforePublish, token, translated.translatedText)) return null
    return { welcome: translated.translatedText, welcomeRevision: latest.key.welcomeRevision,
      sourceHash: latest.sourceHash }
  } catch (error) {
    input.logger.warn({ err: error }, 'website chat welcome translation failed')
    return null
  } finally {
    await releaseClaim(prisma, authorized.key, token).catch((error: unknown) => {
      input.logger.warn({ err: error }, 'website chat welcome translation claim cleanup failed')
    })
  }
}
