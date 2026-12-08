import type { CatalogGuide, InvocationRecord, ProviderMessage } from '@nessie/runtime'
import type { BudgetLimits } from '../agentic-loop.js'
import type { LoopResumeState } from '../loop-resume.js'
import type { ConversationReader } from './conversation-arrivals.js'
import type { ConversationWatermark } from './conversation-watermark.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import type { RunInference } from './run-inference.js'
import type { ThinkingRecorder } from './thinking-recorder.js'

export type RunExecutionAgentLoopInput = {
    allowedToolIds: Set<string>
    budget: BudgetLimits
    // Fraction of the input price a cache read costs on this run's model
    // (resolved once per run in run-job). Cache reads are metered at this
    // weight against the token budget instead of at full input price.
    cacheReadWeight: number
    // Mid-run org-`Budget` probe (throttled by its factory in budget-gate.ts).
    checkBudgetBlocked: () => Promise<boolean>
    /**
     * Where the loop's working state goes at every safe boundary, so a run
     * whose worker dies is resumed in place. See `crash-checkpoint.ts`.
     */
    crashCheckpoint: CrashCheckpointWriter
    deepWaterHandoffGuard: DeepWaterHandoffGuard
    /** The queue's per-job abort signal; a drain stops the loop through it. */
    drainSignal?: AbortSignal
    /** The run-scoped Stop/Pause signal (`run-control.ts`); every tool call listens to it. */
    runSignal?: AbortSignal
    /** State from this run's own crash checkpoint, when it is being resumed. */
    resumeState?: LoopResumeState
    /** Explicit lease takeover of this physical run, with no crash snapshot. */
    recoverDurableView?: boolean
    executorToolset: ExecutorToolset
    explicitGoalIntent: boolean
    /**
     * D3 identity-tool admission, resolved once at run setup. Empty for every
     * ordinary run; a non-empty set means a DM-homed global agent on its own
     * home DM, on an interactive turn from a live human requester.
     */
    identityToolIds: ReadonlySet<string>
    projectDelegatedToolIds: ReadonlySet<string>
    projectOperatorToolIds: ReadonlySet<string>
    liveRequester: boolean
    initialMessages: ProviderMessage[]
    catalogGuides?: readonly CatalogGuide[]
    catalogGuideSourceUserId?: string | null
    inference: RunInference
    /** DeepWater turns retain their own recovery matrix and never suspend. */
    isHandoffTurn: boolean
    /** The run's stored `Run.steeringRequesterUserId` (`run-steering.ts`); null takes nothing mid-run. */
    steeringRequesterUserId: string | null
    /**
     * How the run reads its conversation while it works, and where its reading
     * stands: the crash checkpoint's watermark on a resume, else the window's
     * (`run-arrivals.ts`).
     */
    /** `clockShownAt` is null for a run resumed from its checkpoint, whose transcript holds an older clock. */
    conversation: { reader: ConversationReader; watermark: ConversationWatermark | null; clockShownAt?: Date | null }
    // Caller-owned accumulator: every main-loop, sub-agent AND compaction
    // invocation is pushed here live, so the run's spend is attributable even if
    // the loop throws before returning (see run-job's failure path).
    invocationSink: InvocationRecord[]
    mcpToolset: McpToolset
    /** Called when the run reacts, so the terminal path knows it already spoke. */
    onReacted?: () => void
    resolvedToolIds: Set<string>
    selectedOperationIds: ReadonlySet<string> | null
    // Durable thought log + coalesced live thinking events for the main agent.
    // A delegate sub-agent's reasoning stays silent; its tool steps get lines.
    thinkingRecorder: ThinkingRecorder
    toolPolicy: Record<string, boolean> | null
    // Wind-down instruction for the main loop, or null to disable (delegate
    // sub-agents and DeepWater handoff turns; non-interactive runs keep the
    // silent checkpoint + auto-continue path instead of a chat handover).
    windDownInstruction: string | null
    /** The once-only note for a run taken over in place (`run-resume-notice.ts`), or none. */
    resumeInstruction?: string | null
  }
