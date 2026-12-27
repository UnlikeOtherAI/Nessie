import { reconcileParkedCardBestEffort } from '@nessie/worker/parked-card'
import { prepareNarrativeReader } from '@nessie/worker/checkpoint-admission'
import { mailComposeSendFailure, sendMailComposeCard } from './mail-compose-card-send.js'
import { cancelMailComposeCard, isMailComposeCancel } from './mail-compose-card-cancel.js'
import { browserSignInProof } from './browser-sign-in-progress.js'
import { isAdminActor } from '@nessie/schemas'
import { ExecutorError } from '@nessie/executor-manage'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import { Prisma } from '@prisma/client'
import { type CloudBrowserConnectionProbeDeps } from '@nessie/browser-cloud'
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
  prepareCommsQuestionAnswer,
  CommsQuestionError,
} from '@nessie/team-admin'
import type { AgentCardValue } from '@nessie/team-admin'
import { toInputJson } from '../db/prisma-json.js'
import {
  AgentCardResumeStateSchema,
  AgentCardValueError,
  buildCardOrchestrationPayload,
  buildResponseContent,
  buildResponseMetadata,
  readBrowserSignIn,
  validateSubmission,
  type LoadedAgentCard,
} from './agent-cards.js'
import { claimOpenAgentCard, resumeRunWaitingOnCard } from './agent-card-claim.js'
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
import { ResumeRollback } from '@nessie/team-admin'
import type { RouteDeps } from "../routes/types.js";
import { prepareModelReplacementAnswer, ModelReplacementAnswerError } from './agent-card-model-replacement.js'
import { AgentPortraitCardRequestSchema } from '@nessie/schemas'
import { PortraitCardUnavailable, preparePortraitCardResponse } from './agent-card-portrait.js'
import { NessieSupportCardError, respondToNessieSupportCard } from './nessie-support-card.js'
type ResponseDeps = Pick<
  RouteDeps,
  | "encryptionKeyRing"
  | "fileService"
  | "buildChannelRealtimeScopes"
  | "mcpSecretStore"
  | "messageMemoryCaptureConfig"
  | "humanAuthority"
  | "uoaAssuranceResolver"
  | "prisma"
  | "realtimeHub"
> & {
  authSecret?: string;
  config?: RouteDeps['config'];
  subscriptionSecrets?: RouteDeps['subscriptionSecrets'];
  secretVault?: RouteDeps['secretVault'];
  browserCloudClientFactory?: CloudBrowserConnectionProbeDeps["clientFactory"];
  dashboardCredentials: CredentialStore;
  /** Reads the live name an email signature shows. */
  personDisplays?: RouteDeps['personDisplays'];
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
  ownAnswers: Record<string, string>;
  secretPlacements: AgentCardSecretPlacements;
  secretKeys: string[];
  values: Record<string, AgentCardValue>;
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
    sourceActor?: AuthorizedActionContext;
    actionKey: string;
    card: LoadedAgentCard;
    isOrganizationAdmin: boolean;
    ownAnswers: Record<string, string>;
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
      ownAnswers: input.ownAnswers,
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
  // A person's own answer to a choice is free text like any input, and lands
  // in the same places, so it passes the same interception.
  const intercepted = [
    ...Object.entries(submission.values),
    ...Object.entries(submission.ownAnswers),
  ].find(([, value]) => typeof value === "string" && detectSecrets(value).length > 0);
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
        sourceActor: input.sourceActor,
        ...(deps.secretVault ? { secretVault: deps.secretVault } : {}),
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
        ownAnswers: submission.ownAnswers,
        secretKeys: Object.keys(submission.secrets),
        spec: spec.data,
        values: submission.values,
      }),
      ownAnswers: submission.ownAnswers,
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

/**
 * An agent's sign-in card is done when the person has signed in to the
 * session it names since the card was posted, through their own browser —
 * taking its controls is what saves the login there and stamps
 * `lastSignedInAt` — and has closed that browser, so the resumed run can
 * open the session (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
 * step 6).
 */
const assertBrowserSignInDone = async (
  deps: ResponseDeps,
  card: LoadedAgentCard,
  userId: string,
): Promise<void> => {
  const signIn = readBrowserSignIn(card.browserLogin);
  if (!signIn) return;
  const progress = await browserSignInProof(deps.prisma, {
    agentBrowserId: signIn.agentBrowserId, agentId: card.agentId, userId, createdAt: card.createdAt,
  });
  if (!progress.signedIn) {
    throw new AgentCardResponseError(
      409,
      "BROWSER_SIGN_IN_MISSING",
      `Sign in first: open your browser on the ${signIn.session} session, take the controls and sign in, then press Done.`,
    );
  }
  if (progress.state === 'open') {
    throw new AgentCardResponseError(
      409,
      "BROWSER_SIGN_IN_STILL_OPEN",
      "Your browser is still open on that session. Press Done in the browser, which closes it and finishes this.",
    );
  }
};

export const respondToAgentCard = async (
  deps: ResponseDeps,
  input: {
    actionKey: string;
    card: LoadedAgentCard;
    actorContext: AuthorizedActionContext;
    ownAnswers?: Record<string, string>;
    secrets?: Record<string, string>;
    userAgent?: string;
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
    sourceActor: input.actorContext,
    isOrganizationAdmin: isAdminActor(input.actorContext),
    ownAnswers: input.ownAnswers ?? {},
    secrets: input.secrets ?? {},
    teamId: selectedTeamIdOf(input.actorContext.tenant),
    userId,
    values: input.values ?? {},
  });
  const supportPress = await respondToNessieSupportCard(deps, { actionKey: prepared.actionKey,
    actor: input.actorContext, card: prepared.card, values: prepared.values, userAgent: input.userAgent,
  }).catch((error: unknown) => {
    if (error instanceof NessieSupportCardError) throw new AgentCardResponseError(409, error.code, error.message);
    throw error;
  });
  if (supportPress) return supportPress;
  const portraitRequest = AgentPortraitCardRequestSchema.safeParse(prepared.card.portraitRequest);
  let applyPortrait: Awaited<ReturnType<typeof preparePortraitCardResponse>> | undefined;
  if (portraitRequest.success) {
    try {
      applyPortrait = await preparePortraitCardResponse({
        prisma: deps.prisma, card: prepared.card, request: portraitRequest.data,
        actionKey: prepared.actionKey, actor: input.actorContext, assuranceResolver: deps.uoaAssuranceResolver,
      });
    } catch (error) {
      if (error instanceof PortraitCardUnavailable || error instanceof AgentEditAuthorityError) {
        throw new AgentCardResponseError(409, 'PORTRAIT_CARD_UNAVAILABLE', 'This portrait choice is no longer available. Ask for the current options.');
      }
      throw error;
    }
    prepared.content = prepared.actionKey === 'default' ? 'Use the default avatar.' : 'Generate a new avatar.';
  }
  if (isMailComposeCancel(prepared.card, prepared.actionKey)) {
    if (!await cancelMailComposeCard(deps, prepared.card, input.actorContext)) {
      throw new AgentCardResponseError(409, 'CARD_NOT_OPEN', 'This email form is no longer open.')
    }
    return { cardId: prepared.card.id, status: 'dismissed' }
  }
  if (prepared.card.mailCompose && prepared.actionKey === 'send') {
    try { await sendMailComposeCard(deps, prepared.card, input.actorContext, prepared.values) } catch (error) {
      const refused = mailComposeSendFailure(error)
      if (refused) throw new AgentCardResponseError(409, refused.code, refused.message)
      throw error
    }
    return { cardId: prepared.card.id, status: 'sent' }
  }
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
  await assertBrowserSignInDone(deps, prepared.card, userId);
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
    waitingForPark: boolean;
    responseMessageId: string;
    responseRestricted: boolean;
    rootMessageId: string;
    replyMetadata: ReplyRootMetadata | null;
    secretOutcomes: Record<string, unknown>;
  };
  let shareQuestion;
  try {
    shareQuestion = prepared.card.clientsQuestionCard
      ? await prepareCommsQuestionAnswer(deps.prisma, { cardId: prepared.card.id,
        channelId: prepared.card.channelId, actor: input.actorContext }, undefined,
        { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver }) : null;
  } catch (error) {
    if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE')
      throw new AgentCardResponseError(503, 'AUTHORIZATION_UNAVAILABLE', 'Team access is temporarily unavailable. Try again.');
    if (error instanceof CommsQuestionError || error instanceof Error && error.message === 'UOA_AUTHORIZATION_DENIED')
      throw new AgentCardResponseError(409, 'CLIENTS_QUESTION_UNAVAILABLE', 'Your current team access could not be confirmed.');
    throw error;
  }
  if (shareQuestion && (prepared.actionKey !== 'share_answer' || typeof prepared.values.answer !== 'string')) {
    throw new AgentCardResponseError(422, 'CARD_INVALID_VALUES', 'Share an answer for this customer.');
  }
  if (shareQuestion) prepared.content = `Answer shared; the customer’s agent is resuming.\n\n${prepared.content}`;
  const saved = AgentCardResumeStateSchema.safeParse(prepared.card.resumeState);
  const reader = prepared.card.waitRunId && saved.success
    ? await prepareNarrativeReader(deps.prisma, { id: prepared.card.waitRunId },
      { actor: saved.data.actorContext, admission: deps.humanAuthority })
    : undefined;
  try {
    outcome = await deps.prisma.$transaction(async (tx) => {
      const claimed = await claimOpenAgentCard(tx, prepared.card, {
        ...(Object.keys(prepared.ownAnswers).length > 0
          ? { resolutionOwnAnswers: toInputJson(prepared.ownAnswers) }
          : {}),
        resolutionValues: toInputJson(prepared.values),
        resolvedActionKey: prepared.actionKey,
        resolvedAt: new Date(),
        resolvedByUserId: userId,
        status: "resolved",
      });
      if (!claimed) throw new ResumeRollback("run_not_waiting");
      await applyPortrait?.(tx);
      await replaceModel?.(tx);
      if (executorAccessAnswer) await applyExecutorAccessAnswer(tx, input.actorContext, prepared.card);
      const secretOutcomes = await storeAgentCardSecrets(tx, {
        browserCloud: {
          storeSecret: storeBrowserConnectionSecret(deps),
        },
        card: { agentId: prepared.card.agentId, id: prepared.card.id },
        sourceActor: input.actorContext,
        dashboardCredentials: deps.dashboardCredentials,
        encryptionKeyRing: deps.encryptionKeyRing,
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
      const stored = await tx.agentCard.update({
        select: { waitRunId: true },
        data: {
          responseMessageId: message.id,
          ...(Object.keys(secretOutcomes).length
            ? { secretOutcomes: secretOutcomes as Prisma.InputJsonValue }
            : {}),
        },
        where: { id: prepared.card.id },
      });
      // If the press began before parking, it has no prepared reader for
      // this checkpoint. Keep the answer and admit the continuation after commit.
      const waitingForPark = stored.waitRunId !== null
        && (!prepared.card.waitRunId || prepared.card.resumeState === null);
      if (shareQuestion) {
        await shareQuestion(tx, String(prepared.values.answer));
      } else if (!waitingForPark && !applyPortrait
        && !(await resumeRunWaitingOnCard(tx, prepared.card, userId, reader))) {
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
      }
      return {
        waitingForPark,
        replyMetadata,
        responseMessageId: message.id,
        responseRestricted: prepared.card.message.basisScopes.length > 0,
        rootMessageId,
        secretOutcomes,
      };
    });
  } catch (error) {
    await rollbackAgentCardSecretPlacements(prepared.secretPlacements);
    if (error instanceof PreparedUoaReadExpired || error instanceof CommsQuestionError && error.httpStatus === 503)
      throw new AgentCardResponseError(503, 'AUTHORIZATION_UNAVAILABLE', 'Access must be refreshed. Try again.');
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
      || error instanceof AgentModelSelectionError || error instanceof AgentEditAuthorityError
      || error instanceof CommsQuestionError)
      throw new AgentCardResponseError(409, error.code, error.message);
    if (error instanceof ResumeRollback)
      throw new AgentCardResponseError(
        409,
        "CARD_NOT_OPEN",
        "This card has already been answered or is no longer open.",
      );
    if (error instanceof PortraitCardUnavailable)
      throw new AgentCardResponseError(409, 'PORTRAIT_CARD_UNAVAILABLE', 'This portrait choice is no longer available. Ask for the current options.');
    throw error;
  }
  if (outcome.waitingForPark) {
    await reconcileParkedCardBestEffort(deps.prisma, prepared.card.id, deps.humanAuthority);
  }
  // A committed answer is announced even if its run is still writing the checkpoint.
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
    // Which fields were answered — an own answer is an answer too.
    valueKeys: [...new Set([...Object.keys(prepared.values), ...Object.keys(prepared.ownAnswers)])],
  });
  return {
    cardId: prepared.card.id,
    responseMessageId: outcome.responseMessageId,
    status: "resolved",
  };
};
