import { isAdminActor } from '@nessie/schemas'
import { ExecutorError } from '@nessie/executor-manage'
import { Prisma } from '@prisma/client'
import { adoptPersonalBrowserAccessGrant, CONTROL_CLAIM_TTL_MS, releaseSessionControl, type CloudBrowserConnectionProbeDeps } from '@nessie/browser-cloud'
import type { CredentialStore } from "@nessie/dashboard";
import { enqueueOrchestrateDecide, selectedTeamIdOf } from '@nessie/db'
import { createPgSecretStore } from '@nessie/mcp-manage'
import {
  type AgentCardRespondResult,
  type AuthorizedActionContext,
  AgentCardSpecSchema,
  detectSecrets,
} from '@nessie/schemas'
import type { ReplyRootMetadata } from "@nessie/runtime";
import {
  AgentToolPolicyError,
  AgentModelSelectionError,
  AgentEditAuthorityError,
  createSystemAuthoredReply,
  findTicketWorkThread,
  inheritAgentCardResponseBasis,
} from '@nessie/team-admin'
import { toInputJson } from '../db/prisma-json.js'
import {
  AgentCardResumeStateSchema,
  AgentCardValueError,
  buildCardOrchestrationPayload,
  buildResponseContent,
  buildResponseMetadata,
  readBrowserLoginHandoff,
  readTemporaryBrowserLogin,
  validateSubmission,
  type LoadedAgentCard,
} from './agent-cards.js'
import {
  AgentCardSecretPlacementError,
  resolveAgentCardSecretPlacements,
  rollbackAgentCardSecretPlacements,
  storeAgentCardSecrets,
  type AgentCardSecretPlacements,
} from './agent-card-secret-placement.js'
import { announceAgentCardResponse } from './agent-card-response-announce.js'
import { executorReviewOf, pressExecutorReviewCard } from './agent-card-executor-review.js'
import { applyExecutorAccessAnswer, isExecutorAccessAnswer } from './agent-card-executor-access.js'
import { completeBrowserLoginHandover } from './browser-login-handover.js'
import { ResumeRollback, resumeSuspendedRun } from './run-resume-core.js'
import type { RouteDeps } from "../routes/types.js";
import { prepareModelReplacementAnswer, ModelReplacementAnswerError } from './agent-card-model-replacement.js'
type ResponseDeps = Pick<
  RouteDeps,
  | "encryptionKeyRing"
  | "buildChannelRealtimeScopes"
  | "mcpSecretStore"
  | "messageMemoryCaptureConfig"
  | "prisma"
  | "realtimeHub"
> & {
  config?: RouteDeps['config'];
  subscriptionSecrets?: RouteDeps['subscriptionSecrets'];
  browserCloudClientFactory?: CloudBrowserConnectionProbeDeps["clientFactory"];
  dashboardCredentials: CredentialStore;
};
export class AgentCardResponseError extends Error {
  constructor(
    readonly httpStatus: 403 | 404 | 409 | 422 | 502 | 503,
    readonly code: string,
    message: string,
    readonly fieldKeys?: string[],
  ) {
    super(message);
    this.name = "AgentCardResponseError";
  }
}
type PreparedResponse = {
  card: LoadedAgentCard;
  actionKey: string;
  content: string;
  secretPlacements: AgentCardSecretPlacements;
  secretKeys: string[];
  values: Record<string, string | number | boolean>;
};
const storeBrowserConnectionSecret = (deps: ResponseDeps) =>
  async (tx: Prisma.TransactionClient, apiKey: string): Promise<string> =>
    createPgSecretStore(tx, deps.encryptionKeyRing, {
      purpose: "browser.connection",
      refPrefix: "secret_browserbase_",
    }).put({ accessToken: apiKey });
const prepareResponse = async (
  deps: ResponseDeps,
  input: {
    actionKey: string;
    card: LoadedAgentCard;
    isOrganizationAdmin: boolean;
    secrets: Record<string, string>;
    teamId: string;
    userId: string;
    values: Record<string, unknown>;
  },
): Promise<PreparedResponse> => {
  const { card } = input;
  if (
    card.respondentUserIds.length > 0 &&
    !card.respondentUserIds.includes(input.userId)
  ) {
    throw new AgentCardResponseError(
      403,
      "CARD_NOT_RESPONDENT",
      "This card is waiting for somebody else to answer it.",
    );
  }
  const spec = AgentCardSpecSchema.safeParse(card.spec);
  if (!spec.success)
    throw new AgentCardResponseError(
      409,
      "CARD_NOT_OPEN",
      "This card can no longer be answered.",
    );
  let submission;
  try {
    submission = validateSubmission({
      actionKey: input.actionKey,
      secrets: input.secrets,
      spec: spec.data,
      values: input.values,
    });
  } catch (error) {
    if (error instanceof AgentCardValueError) {
      throw new AgentCardResponseError(
        422,
        "CARD_INVALID_VALUES",
        error.message,
        error.fieldKeys,
      );
    }
    throw error;
  }
  const intercepted = Object.entries(submission.values).find(
    ([, value]) => typeof value === "string" && detectSecrets(value).length > 0,
  );
  if (intercepted) {
    throw new AgentCardResponseError(
      422,
      "SECRET_INTERCEPTED",
      "A possible credential was intercepted before this card was answered. Save it through Secrets instead.",
      [intercepted[0]],
    );
  }
  try {
    const secretPlacements = await resolveAgentCardSecretPlacements(
      deps.prisma,
      {
        browserCloud: {
          ...(deps.browserCloudClientFactory
            ? { clientFactory: deps.browserCloudClientFactory }
            : {}),
          storeSecret: storeBrowserConnectionSecret(deps),
        },
        isOrganizationAdmin: input.isOrganizationAdmin,
        organizationId: card.organizationId,
        secrets: submission.secrets,
        spec: spec.data,
        teamId: input.teamId,
        userId: input.userId,
      },
    );
    return {
      actionKey: input.actionKey,
      card,
      content: buildResponseContent({
        actionKey: input.actionKey,
        secretKeys: Object.keys(submission.secrets),
        spec: spec.data,
        values: submission.values,
      }),
      secretKeys: Object.keys(submission.secrets),
      secretPlacements,
      values: submission.values,
    };
  } catch (error) {
    if (error instanceof AgentCardSecretPlacementError)
      throw new AgentCardResponseError(
        error.httpStatus,
        error.code,
        error.message,
      );
    throw error;
  }
};

export const respondToAgentCard = async (
  deps: ResponseDeps,
  input: {
    actionKey: string;
    card: LoadedAgentCard;
    actorContext: AuthorizedActionContext;
    handoverSessionId?: string;
    secrets?: Record<string, string>;
    values?: Record<string, unknown>;
  },
): Promise<AgentCardRespondResult> => {
  const userId = input.actorContext.actor.actorId;
  // A ticket's work thread is steered only by its board's editors, through
  // their own messages. An answer here would resume the work, or start an
  // ordinary run in its thread, on anyone's say who reads the channel — so
  // no card there is answered (docs/standards/ticket-work.md → "The work
  // thread"). `ticket.work` runs cannot post one; this holds the door shut.
  if (await findTicketWorkThread(deps.prisma, input.card.threadId)) {
    throw new AgentCardResponseError(
      403,
      "TICKET_WORK_THREAD_READ_ONLY",
      "Cards are not answered in a ticket's work thread. Comment on the ticket to give the agent more information.",
    );
  }
  const prepared = await prepareResponse(deps, {
    actionKey: input.actionKey,
    card: input.card,
    isOrganizationAdmin: isAdminActor(input.actorContext),
    secrets: input.secrets ?? {},
    teamId: selectedTeamIdOf(input.actorContext.tenant),
    userId,
    values: input.values ?? {},
  });
  // A review card is pressed, never answered: each press mints a token and
  // resolves nothing (agent-card-executor-review.ts).
  const executorAccessAnswer = isExecutorAccessAnswer(prepared.card, prepared.actionKey);
  if (executorReviewOf(prepared.card) && !executorAccessAnswer) {
    const pressed = await pressExecutorReviewCard(deps, {
      actorContext: input.actorContext,
      card: prepared.card,
      userId,
    });
    if ("refused" in pressed)
      throw new AgentCardResponseError(409, pressed.refused.code, pressed.refused.message);
    return pressed.result;
  }
  let replaceModel;
  try {
    replaceModel = await prepareModelReplacementAnswer(deps, {
      card: prepared.card, actionKey: prepared.actionKey, values: prepared.values, actorContext: input.actorContext,
    });
  } catch (error) {
    if (error instanceof ModelReplacementAnswerError)
      throw new AgentCardResponseError(409, error.code, error.message);
    throw error;
  }
  let outcome: {
    responseMessageId: string;
    responseRestricted: boolean;
    rootMessageId: string;
    replyMetadata: ReplyRootMetadata | null;
    secretOutcomes: Record<string, unknown>;
  };
  try {
    outcome = await deps.prisma.$transaction(async (tx) => {
      const claimed = await tx.agentCard.updateMany({
        data: {
          resolutionValues: toInputJson(prepared.values),
          resolvedActionKey: prepared.actionKey,
          resolvedAt: new Date(),
          resolvedByUserId: userId,
          status: "resolved",
        },
        where: {
          id: prepared.card.id,
          status: "open",
          ...(prepared.card.expiresAt ? { expiresAt: { gt: new Date() } } : {}),
        },
      });
      if (claimed.count !== 1) throw new ResumeRollback("run_not_waiting");
      await replaceModel?.(tx);
      if (executorAccessAnswer) await applyExecutorAccessAnswer(tx, input.actorContext, prepared.card);
      const temporaryLogin = readTemporaryBrowserLogin(prepared.card.browserLogin);
      if (temporaryLogin) {
        // A temporary-login card cannot resume a run until its exact private
        // session is still under this respondent's fresh human claim. Both
        // release and adoption run in the card's conditional transaction.
        const freshGrantSession = input.handoverSessionId
          ? await tx.browserPersonalAccessGrant.findFirst({
            where: {
              id: temporaryLogin.grantId,
              sessionId: input.handoverSessionId,
              status: 'active',
              expiresAt: { gt: new Date() },
              userId,
              session: {
                controlledByUserId: userId,
                controlClaimedAt: { gt: new Date(Date.now() - CONTROL_CLAIM_TTL_MS) },
                status: 'active',
              },
            },
            select: { id: true },
          })
          : null
        if (!prepared.card.waitRunId
          || !freshGrantSession
          || !(await releaseSessionControl(tx, {
            sessionId: input.handoverSessionId!,
            userId,
          }))) throw new ResumeRollback("run_not_waiting");
      }
      const handoff = readBrowserLoginHandoff(prepared.card.browserLogin);
      if (handoff) {
        const completed = await completeBrowserLoginHandover(tx, {
          agentBrowserId: handoff.agentBrowserId,
          organizationId: prepared.card.organizationId,
          requestedByUserId: userId,
          ...(input.handoverSessionId
            ? { sessionId: input.handoverSessionId }
            : {}),
          threadId: prepared.card.threadId,
          userId,
        });
        // Viewer Done must still own the human control claim. Rolling back the
        // CAS makes a concurrent card press or expired control claim harmless.
        if (input.handoverSessionId && !completed.released)
          throw new ResumeRollback("run_not_waiting");
        await tx.agentBrowserLogin.create({
          data: {
            agentBrowserId: handoff.agentBrowserId,
            organizationId: prepared.card.organizationId,
            serviceHint: handoff.service,
            userId,
          },
        });
      }
      const secretOutcomes = await storeAgentCardSecrets(tx, {
        browserCloud: {
          storeSecret: storeBrowserConnectionSecret(deps),
        },
        dashboardCredentials: deps.dashboardCredentials,
        mcpSecretStore: deps.mcpSecretStore,
        organizationId: prepared.card.organizationId,
        placements: prepared.secretPlacements,
        threadId: prepared.card.threadId,
        userId,
      });
      const rootMessageId =
        prepared.card.message.rootMessageId ?? prepared.card.messageId;
      const { message, replyMetadata } = await createSystemAuthoredReply(tx, {
        authorId: userId,
        content: prepared.content,
        followedByUserIds: [userId],
        metadata: buildResponseMetadata({
          actionKey: prepared.actionKey,
          cardId: prepared.card.id,
        }),
        role: "user",
        rootMessageId,
        threadId: prepared.card.threadId,
        userId,
      });
      await inheritAgentCardResponseBasis(tx, {
        organizationId: prepared.card.organizationId,
        responseMessageId: message.id,
        sourceBasis: prepared.card.message.basisScopes,
      });
      await tx.agentCard.update({
        data: {
          responseMessageId: message.id,
          ...(Object.keys(secretOutcomes).length
            ? { secretOutcomes: secretOutcomes as Prisma.InputJsonValue }
            : {}),
        },
        where: { id: prepared.card.id },
      });
      if (prepared.card.waitRunId) {
        const resumeState = AgentCardResumeStateSchema.safeParse(
          prepared.card.resumeState,
        );
        if (resumeState.success) {
          const resumed = await resumeSuspendedRun(tx, {
            eventPayload: { fromCardId: prepared.card.id },
            interactive: resumeState.data.interactive,
            organizationId: prepared.card.organizationId,
            queueKeyPrefix: "run:card",
            resumeActorContext: resumeState.data.actorContext,
            // The respondent, who need not be whoever the parked run acted as.
            resumedByUserId: userId,
            runId: prepared.card.waitRunId,
            suspendedStatus: "waiting_input",
            triggerMessageId: resumeState.data.messageId,
          });
          // `resumeSuspendedRun` always creates a successor. The temporary
          // grant is one task's consent, not a permission for its terminal
          // parked row, so bind it to that exact successor only after the
          // card's one-shot resume proved the old→new continuation edge.
          if (temporaryLogin && !(await adoptPersonalBrowserAccessGrant(tx, {
            expectedOriginalRunId: prepared.card.waitRunId,
            grantId: temporaryLogin.grantId,
            runId: resumed.runId,
            threadId: prepared.card.threadId,
            userId,
          }))) throw new ResumeRollback("run_not_waiting");
          await tx.agentCard.update({
            data: { resumedByRunId: resumed.runId },
            where: { id: prepared.card.id },
          });
          return {
            replyMetadata,
            responseMessageId: message.id,
            responseRestricted: prepared.card.message.basisScopes.length > 0,
            rootMessageId,
            secretOutcomes,
          };
        }
      }
      await enqueueOrchestrateDecide(
        tx,
        buildCardOrchestrationPayload({
          actorContext: input.actorContext,
          agent: prepared.card.agent,
          channelId: prepared.card.channelId,
          content: prepared.content,
          messageId: message.id,
          threadId: prepared.card.threadId,
        }),
        `orchestrate:card:${prepared.card.id}`,
      );
      return {
        replyMetadata,
        responseMessageId: message.id,
        responseRestricted: prepared.card.message.basisScopes.length > 0,
        rootMessageId,
        secretOutcomes,
      };
    });
  } catch (error) {
    await rollbackAgentCardSecretPlacements(prepared.secretPlacements);
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new AgentCardResponseError(
        409,
        "SECRET_NAME_TAKEN",
        "A secret with that name already exists in this scope. Rename or replace it in Secrets.",
      );
    if (error instanceof ExecutorError || error instanceof AgentToolPolicyError
      || error instanceof AgentModelSelectionError || error instanceof AgentEditAuthorityError)
      throw new AgentCardResponseError(409, error.code, error.message);
    if (error instanceof ResumeRollback)
      throw new AgentCardResponseError(
        409,
        "CARD_NOT_OPEN",
        "This card has already been answered or is no longer open.",
      );
    throw error;
  }
  // Committed: the card is resolved, its reply written, its run resumed. What
  // follows only announces that, so it can fail without failing the press.
  await announceAgentCardResponse(deps, {
    actionKey: prepared.actionKey,
    actorContext: input.actorContext,
    card: prepared.card,
    content: prepared.content,
    responseMessageId: outcome.responseMessageId,
    responseRestricted: outcome.responseRestricted,
    rootMessageId: outcome.rootMessageId,
    secretKeys: prepared.secretKeys,
    secretOutcomes: outcome.secretOutcomes,
    userId,
    valueKeys: Object.keys(prepared.values),
  });
  return {
    cardId: prepared.card.id,
    responseMessageId: outcome.responseMessageId,
    status: "resolved",
  };
};
