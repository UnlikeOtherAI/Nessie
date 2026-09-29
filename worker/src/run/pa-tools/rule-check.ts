import { createHash } from 'node:crypto'

import type { ChoiceDecider } from '@deep/agent'
import { writeAuditEntry } from '@nessie/db'
import { createJevDecider } from '@nessie/runtime'
import {
  RULE_CHECK_DEFAULT_MINIMUM,
  RULE_CHECK_MAX_REPEATS,
  RULE_CHECK_TOOL_ID,
  RuleCheckInputSchema,
  type RuleCheckResult,
} from '@nessie/schemas'

import { judgeRules, RuleCheckTooLargeError, type RuleToCheck } from '../rule-check/judge.js'
import { readResources, type ReadResources } from '../rule-check/resources.js'
import { resolveRules, RuleSourceError } from '../rule-check/rules.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'

/**
 * `rule_check` (docs/standards/rule-checks.md): read the resources through
 * their gates, gather the rules, ask Jev per part, aggregate, localise, and
 * say so — a builtin like any other, recorded as a tool call, advisory
 * everywhere. A check's identity is the hash of its resources' identities
 * and its rules; the fifth check of one identity in a run is refused.
 */

const JEV_DEADLINE_MS = 30_000

export type RuleCheckDependencies = {
  /** A scripted decider for tests; production builds Jev's from the run's lane. */
  decider?: ChoiceDecider
}

const REPEAT_REFUSAL = 'You have checked this four times; say which rules still break and why.'

const checkIdentity = (read: ReadResources, rules: readonly RuleToCheck[]): string =>
  createHash('sha256')
    .update(JSON.stringify({
      refused: read.refused.map((entry) => `${entry.kind}:${entry.id}`),
      resources: read.read.map((entry) => `${entry.kind}:${entry.id}`),
      rules: rules.map((rule) => rule.text),
    }))
    .digest('hex')
    .slice(0, 16)

const noLaneSentence = 'No rule checker on this lane: this run uses a personal subscription or a local model, so Jev '
  + 'cannot be asked. Read the resource and judge each rule yourself, and say the check could not run.'

const renderRule = (rule: RuleCheckResult['rules'][number]): string[] => {
  const probability = rule.probability === null ? '' : ` (${rule.probability.toFixed(2)})`
  return [
    `${rule.ruleId} ${rule.verdict}${probability} — ${rule.rule} [${rule.source}]`,
    ...rule.evidence.map((evidence) => `  · ${evidence.resource} › ${evidence.where}: “${evidence.excerpt}”`),
  ]
}

/** The fixed sentences a result is made of; the first line is what the thought process shows. */
export const renderRuleCheck = (result: RuleCheckResult): string => {
  const what = result.read.map((entry) => entry.label).join(', ') || 'nothing readable'
  const { counts } = result
  const tally = [
    `${counts.breaks} broken`,
    `${counts.unsure} unsure`,
    `${counts.keeps} kept`,
    ...(counts.unavailable > 0 ? [`${counts.unavailable} unavailable`] : []),
  ].join(', ')
  const lines = [`Checked ${what} against ${counts.rules} rule${counts.rules === 1 ? '' : 's'}: ${tally}. checkId=${result.checkId}`]
  if (result.unavailable === 'no_lane') lines.push(noLaneSentence)
  else if (result.unavailable) lines.push(`The check could not run (${result.unavailable}); do not claim the work was checked.`)
  if (result.partial) {
    lines.push('A resource was read in several parts, so a rule about the whole (a section that must exist, an order '
      + 'that must hold) cannot be judged from one part: judge those yourself.')
  }
  for (const rule of result.rules) lines.push(...renderRule(rule))
  if (result.refused.length > 0) {
    lines.push(`Not read: ${result.refused.map((entry) => `${entry.kind} ${entry.id} — ${entry.reason}`).join('; ')}`)
  }
  lines.push('A verdict informs; it approves nothing. Fix what breaks or say why the rule does not apply.')
  return lines.join('\n')
}

const audit = async (
  context: BuiltinToolRuntimeContext,
  result: RuleCheckResult,
  sources: string[],
  minimum: number,
) => {
  try {
    await writeAuditEntry(context.prisma, {
      organizationId: context.channel.organizationId,
      channelId: context.channel.id,
      actorType: 'agent',
      actorId: context.agentId,
      action: 'rule_check.ran',
      resourceType: 'run',
      resourceId: context.run.id,
      outcome: result.unavailable ? 'error' : 'success',
      requestId: context.actorContext.actionContext.requestId,
      metadata: {
        calls: result.calls,
        checkId: result.checkId,
        counts: result.counts,
        minimum,
        refused: result.refused.map((entry) => ({ id: entry.id, kind: entry.kind })),
        resources: result.read.map((entry) => ({ id: entry.id, kind: entry.kind })),
        ruleSources: sources,
        ...(result.unavailable ? { unavailable: result.unavailable } : {}),
      },
    })
  } catch {
    // The check's answer stands whether or not the trail could be written.
  }
}

export const runRuleCheckTool = async (
  context: BuiltinToolRuntimeContext,
  input: unknown,
  dependencies: RuleCheckDependencies = {},
): Promise<ToolExecutionResult> => {
  const parsed = RuleCheckInputSchema.parse(input)
  const minimum = parsed.minimum ?? RULE_CHECK_DEFAULT_MINIMUM
  const kinds = parsed.resources.map((resource) => resource.kind).join(',')
  const done = (identity: string, outputPreview: string): ToolExecutionResult => ({
    inputSummary: `identity=${identity} resources=${kinds}`,
    outputPreview,
    toolName: RULE_CHECK_TOOL_ID,
  })

  let resolved
  try {
    resolved = await resolveRules(context, parsed.rules)
  } catch (error) {
    if (error instanceof RuleSourceError) return done('none', error.message)
    throw error
  }
  const read = await readResources(context, parsed.resources)
  const checkId = checkIdentity(read, resolved.rules)
  const empty = { breaks: 0, keeps: 0, rules: resolved.rules.length, unavailable: resolved.rules.length, unsure: 0 }
  const base = {
    calls: 0,
    checkId,
    partial: false,
    read: read.read.map((entry) => ({ id: entry.id, kind: entry.kind, label: entry.label })),
    refused: read.refused,
  }
  const unavailable = (reason: RuleCheckResult['unavailable']): RuleCheckResult => ({
    ...base,
    counts: empty,
    rules: resolved.rules.map((rule) => ({
      evidence: [], probability: null, rule: rule.text, ruleId: rule.id, source: rule.source, verdict: 'unavailable',
    })),
    unavailable: reason,
  })

  if (resolved.rules.length === 0) {
    return done(checkId, 'No rule could be read from the sources given; nothing was checked.')
  }
  if (read.read.length === 0) {
    const result = unavailable('no_resource')
    await audit(context, result, resolved.sources, minimum)
    return done(checkId, renderRuleCheck(result))
  }

  // The fifth check of one identity in a run: fix and recheck is the loop,
  // not checking again. Counted from the run's own tool-call rows, which is
  // the same on every replica and survives a resume.
  const repeats = await context.prisma.toolCall.count({
    where: { runId: context.run.id, toolName: RULE_CHECK_TOOL_ID, inputSummary: { contains: `identity=${checkId}` } },
  })
  if (repeats >= RULE_CHECK_MAX_REPEATS) return done(checkId, REPEAT_REFUSAL)

  if (!dependencies.decider && !context.jevLane) {
    const result = unavailable('no_lane')
    await audit(context, result, resolved.sources, minimum)
    return done(checkId, renderRuleCheck(result))
  }
  const decider = dependencies.decider ?? createJevDecider(context.jevLane ?? null, { component: 'rule-checks' })

  let judged
  try {
    judged = await judgeRules(decider, {
      deadlineMs: JEV_DEADLINE_MS, minimum, resources: read.read, rules: resolved.rules,
    })
  } catch (error) {
    if (error instanceof RuleCheckTooLargeError) return done(checkId, error.message)
    throw error
  }
  const result: RuleCheckResult = {
    ...base,
    calls: judged.calls,
    counts: judged.counts,
    partial: judged.partial,
    rules: judged.rules,
    ...(judged.unavailable ? { unavailable: judged.unavailable } : {}),
  }
  await audit(context, result, resolved.sources, minimum)
  return done(checkId, renderRuleCheck(result))
}
