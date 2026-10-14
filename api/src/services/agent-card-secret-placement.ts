/** Persist admitted card credentials inside the winning press transaction. */
import type { Prisma } from '@prisma/client'
import { storeInstanceSecret, type SecretStore } from '@nessie/mcp-manage'
import { detectSecrets, maskSecretValue } from '@nessie/schemas'
import { persistPreparedBrowserbaseCardConnection, type BrowserbaseCardSecretDeps } from './browserbase-card-connection.js'
import { createDashboardMembership, setSourceCredential, type CredentialStore } from '@nessie/dashboard'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { storeBrowserFieldSecrets } from './agent-card-browser-field.js'
import type { AgentCardSecretPlacements } from './agent-card-secret-destinations.js'
export {
  AgentCardSecretPlacementError, resolveAgentCardSecretPlacements, rollbackAgentCardSecretPlacements,
  type AgentCardSecretPlacements, type BrowserbaseCardSecretDeps,
} from './agent-card-secret-destinations.js'

const MIN_REDACTABLE_SECRET_LENGTH = 12

/** Store validated secrets inside the press transaction, then return safe facts only. */
export const storeAgentCardSecrets = async (
  tx: Prisma.TransactionClient,
  input: {
    browserCloud: Pick<BrowserbaseCardSecretDeps, 'storeSecret'>
    /** The card pressed: a page password's entry belongs to it and its agent. */
    card: { agentId: string; id: string }
    dashboardCredentials: CredentialStore
    /** The deployment ring a page password is sealed under. */
    encryptionKeyRing: EncryptionKeyRingInput
    mcpSecretStore: SecretStore
    organizationId: string
    placements: AgentCardSecretPlacements
    threadId: string
    userId: string
  },
): Promise<Record<string, unknown>> => {
  const outcomes: Record<string, unknown> = {}

  Object.assign(outcomes, await storeBrowserFieldSecrets(tx, {
    card: input.card,
    encryptionKeyRing: input.encryptionKeyRing,
    organizationId: input.organizationId,
    placements: input.placements.browserField,
    userId: input.userId,
  }))

  for (const placement of input.placements.browserbaseConnection) {
    // Persist only after the card's conditional claim has won.
    await persistPreparedBrowserbaseCardConnection(tx, input.browserCloud, placement)
    outcomes[placement.key] = {
      kind: 'browserbase_connection',
      scope: placement.scope,
    }
  }

  for (const placement of input.placements.vault) {
    const secret = await tx.secret.create({
      data: {
        createdById: input.userId,
        ...(placement.description === undefined ? {} : { description: placement.description }),
        name: placement.name,
        organizationId: input.organizationId,
        ...(placement.provider === undefined ? {} : { provider: placement.provider }),
        reference: placement.written.reference,
        scopeId: placement.scopeId,
        scopeType: placement.scopeType,
        vaultReference: placement.written.vaultReference,
      },
      select: { id: true, reference: true },
    })
    // Take the credential back out of the conversation it leaked into. The
    // message is bounded to this card's own thread, and the replacement is
    // computed here — the exact value the person typed, masked to its
    // structural prefix, plus a scanner pass for anything alongside it. An
    // agent chooses the target, never the text.
    //
    // The length floor is what stops this being a defacement tool: the rewrite
    // replaces every occurrence of the submitted value, so a card naming
    // somebody else's message plus a presser who types a common word would
    // otherwise scribble over that message. Nothing shorter than the shortest
    // credential the scanner will match is worth scrubbing.
    let redactedMessageId: string | null = null
    if (placement.redactMessageId && placement.value.length >= MIN_REDACTABLE_SECRET_LENGTH) {
      const message = await tx.message.findFirst({
        select: { content: true, id: true },
        where: { id: placement.redactMessageId, threadId: input.threadId },
      })
      if (message?.content?.includes(placement.value)) {
        // Only the credential's own spans are rewritten. Running the scanner
        // across the whole message would let one press mangle unrelated text in
        // somebody else's message on a single false positive.
        const recognised = detectSecrets(placement.value)[0]
        const mask = recognised
          // A recognised credential keeps `sk_live_`, which is what makes the
          // replacement legible as "a Stripe key was here".
          ? maskSecretValue(placement.value, recognised.type)
          : maskSecretValue(placement.value, 'high_entropy_token', { revealPrefix: false })
        await tx.message.update({
          // `editedAt` is what tells every later render that this text is not
          // what its author wrote. A silent rewrite would be worse than the
          // leak it fixes.
          data: {
            content: message.content.split(placement.value).join(mask),
            editedAt: new Date(),
          },
          where: { id: message.id },
        })
        redactedMessageId = message.id
      }
    }

    // Safe facts only: a name and a reference the person can already see on
    // the Secrets screen. Never the value, and never the vault path.
    outcomes[placement.key] = {
      kind: 'vault_secret',
      name: placement.name,
      ...(redactedMessageId ? { redactedMessageId } : {}),
      reference: secret.reference,
      scopeType: placement.scopeType,
    }
  }

  for (const placement of input.placements.connector) {
    const stored = await storeInstanceSecret(tx, input.mcpSecretStore, {
      access: input.placements.mcpAccess ?? { role: null },
      authConfig: placement.authConfig,
      authMethod: placement.authMethod,
      instance: placement.instance,
      secret: placement.value,
      ...(placement.shared === undefined ? {} : { shared: placement.shared }),
      userId: input.userId,
    })
    outcomes[placement.key] = {
      instanceId: placement.instance.id,
      kind: 'connector_credential',
      placement: stored.placement,
    }
  }

  for (const placement of input.placements.dashboardSource) {
    await setSourceCredential(
      {
        actor: placement.actor,
        // Placing a credential reads no knowledge source.
        membership: createDashboardMembership(tx, { authority: { teamId: placement.teamId } }),
        prisma: tx,
      },
      {
        sourceId: placement.sourceId,
        mode: placement.mode,
        ...(placement.headerName ? { headerName: placement.headerName } : {}),
        plaintext: placement.value,
      },
      input.dashboardCredentials,
    )
    outcomes[placement.key] = {
      kind: 'dashboard_source_credential',
      sourceId: placement.sourceId,
    }
  }

  return outcomes
}
