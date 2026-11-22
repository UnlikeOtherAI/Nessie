import { useTranslation } from 'react-i18next'
import type { DeepWaterBriefView } from '@nessie/schemas'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { effectiveBrief } from './brief-edits'
import { PLAN_IDS, type BriefPlans, type PlanId } from './brief-plans'
import { reportDetail } from './report-detail'
import { chapterDepthOptionLabel, depthOptionLabel, languageName, recencyOptionLabel,
  searchQualityOptionLabel, settingLabel, writingStyleOptionLabel } from './research-presentation'

export const BriefPlanComparison = ({ brief, plans, onSelect }: {
  brief: DeepWaterBriefView
  plans: BriefPlans
  onSelect: (id: PlanId) => void
}) => {
  const { t, i18n } = useTranslation('deepWater')
  const options = PLAN_IDS.map(id => {
    const { settings, pillars } = effectiveBrief(brief, plans.options[id])
    const languages = [...new Set(['en', ...settings.languages])].map(code => languageName(code, i18n.language))
    return { id, sections: pillars.map(pillar => pillar.trim()).filter(Boolean).join(' · '), facts: {
      recency: recencyOptionLabel(settings.recency),
      languages: languages.join(', '),
      chapterDepth: chapterDepthOptionLabel(reportDetail(settings)),
      depth: depthOptionLabel(settings.depth),
      searchQuality: searchQualityOptionLabel(settings.searchQuality),
      writingStyle: writingStyleOptionLabel(settings.writingStyle),
      outputLanguage: languageName(settings.outputLanguage, i18n.language),
    } }
  })
  const fields = ['recency', 'languages', 'chapterDepth', 'depth', 'searchQuality', 'writingStyle', 'outputLanguage'] as const
  const showField = (key: typeof fields[number]) => key === 'recency' || key === 'languages'
    || options.some(option => option.facts[key] !== options[0]!.facts[key])

  return (
    <details className="border-b border-[color:var(--sep)] pb-2" data-testid="research-brief-plans"
      onToggle={event => { if (event.currentTarget.open) onSelect(plans.selected) }}>
      <summary className="cursor-pointer py-3 text-sm font-medium text-[color:var(--tx)]">
        {t('plans.compare')} · {t(`plans.${plans.selected}`)}
      </summary>
      {brief.analysis?.sourceTypes.length ? (
        <p className="mb-3 text-sm text-[color:var(--tx2)]">
          {t('analysis.sources')}: {brief.analysis.sourceTypes.join(', ')}
        </p>
      ) : null}
      <ChoiceGroup className="[&>div]:md:grid-cols-3" label={t('plans.compare')} labelHidden
        onChange={onSelect} value={plans.selected} variant="card" options={options.map(({ id, sections, facts }) => ({
          value: id,
          label: t(`plans.${id}`),
          description: (
            <span className="flex flex-col gap-1 [overflow-wrap:anywhere]">
              <span>{t('brief.pillarsTitle')}: {sections || t('brief.noPillars')}</span>
              {fields.filter(showField).map(key => <span key={key}>{settingLabel(key)}: {facts[key]}</span>)}
            </span>
          ),
        }))} />
    </details>
  )
}
