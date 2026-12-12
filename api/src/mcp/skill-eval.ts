import type { NessieMode } from '@nessie/config'

import { ticketContextPlacebo } from './skills/projects-ticket-context-placebo.js'
import { ticketContextSkill } from './skills/projects-ticket-context.js'
import type { SectionSkill } from './skills/skill.js'

/**
 * The arms of the `projects.ticket-context` pilot
 * (docs/plans/2026-12-10-mcp-sections-and-skills/evals.md, "Arms").
 *
 * An evaluation stack serves each arm on request, so one running build, one
 * fixture and one credential can run a task in every arm in a random order.
 * Only a `local` install can switch them on (`NESSIE_MCP_SKILL_EVAL`), and the
 * setting refuses to start anywhere else. With the switch off the request
 * header is ignored and the real skill is listed and served, so no deployment
 * lists the placebo or answers with it.
 */

/** A1: no workflow skill. A2: the real skill, which is also what no arm gives. A3: its placebo. */
export type SkillEvalArm = 'a1' | 'a2' | 'a3'

export const SKILL_EVAL_SETTING = 'NESSIE_MCP_SKILL_EVAL'
export const SKILL_EVAL_ARM_HEADER = 'x-nessie-skill-eval-arm'

/** Whether this deployment serves the evaluation arms. Read once, at boot. */
export const skillEvalEnabled = (mode: NessieMode, env: NodeJS.ProcessEnv = process.env): boolean => {
  const value = env[SKILL_EVAL_SETTING]?.trim().toLowerCase()
  if (value === undefined || value === '' || value === 'false' || value === '0') return false
  if (mode !== 'local') {
    throw new Error(`${SKILL_EVAL_SETTING} is not allowed in ${mode} mode: the skill evaluation arms exist for a local `
      + 'evaluation stack only. Unset it.')
  }
  return true
}

/** The arm a request names by header. A request that names none gets the real skill. */
export const skillEvalArmOf = (header: unknown): SkillEvalArm | 'invalid' =>
  header === undefined || header === '' ? 'a2' : header === 'a1' || header === 'a2' || header === 'a3'
    ? header : 'invalid'

/** The pilot's workflow skills as an arm serves them: A1 lists none, A3 serves the placebo. */
export const pilotWorkflows = (arm?: SkillEvalArm): SectionSkill[] =>
  arm === 'a1' ? [] : [arm === 'a3' ? ticketContextPlacebo : ticketContextSkill]
