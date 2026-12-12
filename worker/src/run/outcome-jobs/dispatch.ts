import { runCreateGoalTool, runGetGoalTool, runUpdateGoalTool } from './goal-tools.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { runOutcomeJobOpenTool } from './open.js'
import { runOutcomeJobStopTool } from './stop.js'
import {
  runOutcomeJobAccessBlockTool, runOutcomeJobApproveTool, runOutcomeJobArtifactTool,
  runOutcomeJobDesignTool, runOutcomeJobDiscoverTool, runOutcomeJobFinishTool,
  runOutcomeJobPresentTool, runOutcomeJobProposeTool, runOutcomeJobSaveTeamTool,
  runOutcomeJobStartTool,
} from './tools.js'

type Runner = (context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>) => Promise<ToolExecutionResult>

const runners: Record<string, Runner> = {
  create_goal: runCreateGoalTool, get_goal: runGetGoalTool, update_goal: runUpdateGoalTool,
  outcome_job_start: runOutcomeJobStartTool,
  outcome_job_open: runOutcomeJobOpenTool,
  outcome_job_design: runOutcomeJobDesignTool,
  outcome_job_discover: runOutcomeJobDiscoverTool,
  outcome_job_propose: runOutcomeJobProposeTool,
  outcome_job_present: runOutcomeJobPresentTool,
  outcome_job_approve: runOutcomeJobApproveTool,
  outcome_job_artifact: runOutcomeJobArtifactTool,
  outcome_job_access_block: runOutcomeJobAccessBlockTool,
  outcome_job_finish: runOutcomeJobFinishTool,
  outcome_job_stop: runOutcomeJobStopTool,
  outcome_job_save_team: runOutcomeJobSaveTeamTool,
}

export const dispatchOutcomeJobTool = (
  name: string, context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): (() => Promise<ToolExecutionResult>) | null => {
  const runner = Object.hasOwn(runners, name) ? runners[name] : undefined
  return runner ? () => runner(context, args) : null
}
