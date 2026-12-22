import type { AgentStoreFindingDetail } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { toggled } from '../../../components/features/agent-store/install-view'
import { findingSentenceKey, orderFindings, passage } from '../../../components/features/agent-store/publish/publish-view'

type Decisions = {
  busy: boolean
  edit: () => void
  exclude?: () => void
  decide: (id: string, keep: boolean) => void
}

export function useStoreFindings() {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set())
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set())
  const reset = () => { setVisible(new Set()); setSeen(new Set()) }
  const rows = (findings: readonly AgentStoreFindingDetail[], text: string, actions?: Decisions) => {
    const body: AdminItem[] = []
    const fold = (id: string, show: string, content: string, hide = show) => {
      body.push({ id, kind: 'button', label: visible.has(id) ? hide : show, run: () => {
        setVisible(previous => toggled(previous, id, !previous.has(id)))
        setSeen(previous => toggled(previous, id, true))
      } })
      if (visible.has(id)) body.push({ id: id + '-text', kind: 'row', label: content })
    }
    const requirements = {
      fix: t('publish.requirementFix'), decide: t('publish.requirementDecide'), note: t('publish.requirementNote'),
    }
    for (const finding of orderFindings(findings)) {
      const { id, decision: kept } = finding
      const info = [requirements[finding.requirement], t('publish.line', { line: finding.line })]
      if (kept) info.push(t(kept.byViewer ? 'publish.keptByYou' : 'publish.keptBySomeone',
        { date: dates.date(kept.keptAt) }))
      const voice = actions ? 'publisher' : 'reviewer'
      body.push({ id, kind: 'row', detail: info.join(' · '),
        label: t(`finding.${findingSentenceKey(finding.detector, voice)}`, { match: finding.match ?? '' }) })
      const key = id + '-passage'
      fold(key, t('publish.showPassage'), passage(text, finding.start, finding.end), t('publish.hidePassage'))
      if (finding.rationale) fold(id + '-reason', t('publish.whyFlagged'), finding.rationale)
      if (!actions) continue
      if (finding.requirement === 'fix') {
        body.push({ id: id + '-edit', kind: 'button', label: t('publish.editText'), disabled: actions.busy, run: actions.edit })
        if (actions.exclude) body.push({ id: id + '-exclude', kind: 'button', label: t('publish.leaveItemOut'),
          disabled: actions.busy, run: actions.exclude })
      }
      if (kept || finding.requirement === 'decide') {
        const unseen = !kept && !seen.has(key)
        if (unseen) body.push({ id: id + '-help', kind: 'notice', label: t('publish.keepHelp') })
        body.push({ id: id + '-decision', kind: 'button', label: t(kept ? 'publish.undo' : 'publish.keep'),
          primary: !kept, disabled: actions.busy || unseen, run: () => actions.decide(id, !kept) })
      }
    }
    return body
  }
  return { rows, reset }
}
