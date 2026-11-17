import { settleAppConnectionRequest } from './app-connection-continuation.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  admitConnectionAddress, admitConnectionFields, connectionFieldSetOfTransport, ConnectionFieldsError,
  reconnectAppConnection,
  resolveCredentialRef, testInstance, writeFirstPartyTenant, type AppConnectContext,
} from '@nessie/mcp-manage'
import { AppConnectionRequestActionError, APP_CONNECTION_REQUEST_ACTION_ERROR_CODES } from './app-connection-request-actions.js'
import { getAppConnectionRequestPresenter, prepareAppConnectionPresenterRead } from './app-connection-request-presenter.js'

const refuse: () => never = () => {
  throw new AppConnectionRequestActionError(APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
    'This connection is no longer waiting for this action.')
}

export const submitAppConnectionClient = async (prisma: PrismaClient, context: AppConnectContext,
  requestId: string, client: { clientId: string; clientSecret: string; connectionFields?: Record<string, string> },
) => {
  const presenterRead = await prepareAppConnectionPresenterRead(prisma, context.actorContext, requestId)
  const attempt = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${context.actorContext.actor.actorId}:${requestId}`}, 0))`
    const card = await getAppConnectionRequestPresenter(tx as unknown as PrismaClient,
      context.actorContext, requestId, presenterRead)
    if (!card || new Date(card.expiresAt) <= new Date()
      || card.status !== 'needs_client' && !(card.status === 'failed' && card.failureCode === 'oauth_invalid_client')) refuse()
    const row = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
    if (!row.mcpInstanceId || !context.oauth.secretStore) refuse()
    const instance = await tx.mcpServerInstance.findFirstOrThrow({ where: { id: row.mcpInstanceId,
      organizationId: context.actorContext.tenant.organizationId, scopeType: 'user', scopeId: context.actorContext.actor.actorId },
      include: { catalogEntry: { select: { defaultTransportConfig: true } } } })
    // A client made in one account of an app at the customer's own address
    // signs in only there, so it is sealed with that account's fields.
    const fieldSet = connectionFieldSetOfTransport(instance.catalogEntry.defaultTransportConfig)
    if (!fieldSet.fields.length && client.connectionFields !== undefined) {
      throw new ConnectionFieldsError([], 'This app takes no connection details.')
    }
    const urlSafety = { resolveHost: context.oauth.resolveHost }
    // A remote at the customer's own address: the client is for the address this connection holds.
    const values = fieldSet.remoteAddress
      ? await admitConnectionAddress(fieldSet.remoteAddress, instance.transportConfig, client.connectionFields,
        urlSafety)
      : fieldSet.fields.length ? await admitConnectionFields(fieldSet, client.connectionFields, urlSafety) : null
    const sealed = JSON.stringify({ clientId: client.clientId, clientSecret: client.clientSecret,
      ...(values ? { connectionFields: values } : {}) })
    const oauthClientRef = context.oauth.secretStore.putInTransaction
      ? await context.oauth.secretStore.putInTransaction(tx, { accessToken: sealed })
      : await context.oauth.secretStore.put({ accessToken: sealed })
    await tx.mcpServerInstance.update({ where: { id: instance.id }, data: {
      transportConfig: { ...(instance.transportConfig as Record<string, string>), oauthClientRef },
    } })
    const attempt = await tx.agentAppConnectionRequest.update({ where: { id: requestId },
      data: { status: 'connecting', failureCode: null, connectAttemptRevision: { increment: 1 } },
      select: { connectAttemptRevision: true },
    })
    return { instanceId: instance.id, attemptRevision: attempt.connectAttemptRevision }
  })
  const outcome = await reconnectAppConnection({ ...context,
    oauth: { ...context.oauth, requestBinding: { requestId, attemptRevision: attempt.attemptRevision } },
  }, attempt.instanceId)
  if (outcome.status === 'authorize') return { status: outcome.status, authorizationUrl: outcome.authorizationUrl }
  return { status: outcome.status }
}

export const selectAppConnectionResource = async (prisma: PrismaClient, context: AppConnectContext,
  requestId: string, resourceId: string,
): Promise<void> => {
  const presenterRead = await prepareAppConnectionPresenterRead(prisma, context.actorContext, requestId)
  const attempt = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${context.actorContext.actor.actorId}:${requestId}`}, 0))`
    const card = await getAppConnectionRequestPresenter(tx as unknown as PrismaClient,
      context.actorContext, requestId, presenterRead)
    if (!card || new Date(card.expiresAt) <= new Date() || card.status !== 'selecting_resources') refuse()
    const row = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
    if (!row.mcpInstanceId) refuse()
    const instance = await tx.mcpServerInstance.findUniqueOrThrow({ where: { id: row.mcpInstanceId } })
    const config = instance.transportConfig as { resources?: { id: string; name: string }[] }
    const tenant = config.resources?.find((item) => item.id === resourceId)
    if (!tenant) refuse()
    await writeFirstPartyTenant(tx, { organizationId: row.organizationId, instanceId: instance.id, tenant })
    await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { status: 'connecting' } })
    const credentialRef = await resolveCredentialRef(tx, instance.id, {
      userId: context.actorContext.actor.actorId, organizationId: row.organizationId,
      teamId: context.actorContext.tenant.teamId,
      expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId },
    })
    if (!credentialRef) refuse()
    return { instanceId: instance.id, revision: row.connectAttemptRevision, credentialRef }
  })
  const assertAttempt = async (tx: Prisma.TransactionClient) => {
    const current = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
    if (current.connectAttemptRevision !== attempt.revision || current.mcpInstanceId !== attempt.instanceId
      || current.status !== 'connecting') refuse()
    const ref = await resolveCredentialRef(tx, attempt.instanceId, { userId: context.actorContext.actor.actorId,
      organizationId: context.actorContext.tenant.organizationId, teamId: context.actorContext.tenant.teamId })
    if (ref !== attempt.credentialRef) refuse()
  }
  await testInstance(prisma, context.actorContext.tenant.organizationId, attempt.instanceId, {
    expectedCredentialRef: attempt.credentialRef,
    sourceActor: context.actorContext, probeUserId: context.actorContext.actor.actorId,
    probeTeamId: context.actorContext.tenant.teamId,
    secretResolver: context.secretResolver,
    managerFactory: context.managerFactory,
    authorizeWrite: async tx => {
      if (!await getAppConnectionRequestPresenter(tx as unknown as PrismaClient,
        context.actorContext, requestId, presenterRead)) refuse()
      await assertAttempt(tx)
    },
  })
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agent_app_connection_requests WHERE id = ${requestId}::uuid FOR UPDATE`
    if (!await getAppConnectionRequestPresenter(tx as unknown as PrismaClient,
      context.actorContext, requestId, presenterRead)) refuse()
    await assertAttempt(tx)
    await tx.agentAppConnectionRequest.updateMany({ where: { id: requestId, status: 'connecting' },
      data: { status: 'awaiting_grant' } })
  })
  await settleAppConnectionRequest(prisma, requestId, undefined, undefined, context.actorContext)
}
