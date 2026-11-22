import type { DeepWaterBriefView } from '@nessie/schemas'
import { NO_EDITS, effectiveBrief, pillarsProblem, reviveBriefEdits, withPillarsEdit, withReportDetailEdit,
  withSettingEdit, type BriefEdits } from './brief-edits'
import { reportDetail } from './report-detail'

export const PLAN_IDS = ['working', 'section', 'dates'] as const
export type PlanId = typeof PLAN_IDS[number]
export type BriefPlans = {
  revision: number
  selected: PlanId
  options: Record<PlanId, BriefEdits>
}

/** Each option is an ordinary set of brief edits. The editor owns the active option. */
export const briefPlans = (
  brief: DeepWaterBriefView,
  edits: BriefEdits,
  saved?: BriefPlans,
): BriefPlans | null => {
  if (brief.revision === null) return null
  if (saved && saved.revision === brief.revision) {
    return { ...saved, options: { ...saved.options, [saved.selected]: edits } }
  }
  // Seed alternatives from the published revision even if the working plan already has edits.
  const { settings, pillars } = effectiveBrief(brief, NO_EDITS)
  if (pillarsProblem(pillars)) return null
  const firstSection = pillars.find((pillar) => pillar.trim())
  if (!firstSection) return null
  const section = withPillarsEdit(brief, NO_EDITS, [firstSection])
  return {
    revision: brief.revision,
    selected: 'working',
    options: {
      working: edits,
      section: withReportDetailEdit(brief, section, reportDetail(settings) === 'detailed' ? 'brief' : 'detailed'),
      dates: withSettingEdit(brief, NO_EDITS, 'recency', settings.recency === 'any' ? 'month' : 'any'),
    },
  }
}

export const reviveBriefPlans = (stored: unknown): BriefPlans | undefined => {
  if (!stored || typeof stored !== 'object') return
  const { revision, selected, options } = stored as Partial<BriefPlans>
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0
    || !selected || !PLAN_IDS.includes(selected) || !options
    || !PLAN_IDS.every(id => options[id] && typeof options[id] === 'object')) return
  return { revision, selected, options: {
    working: reviveBriefEdits(options.working),
    section: reviveBriefEdits(options.section),
    dates: reviveBriefEdits(options.dates),
  } }
}
