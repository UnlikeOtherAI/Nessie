import { useTranslation } from 'react-i18next'
import { ConversationStarters } from '../../../shared/ConversationStarters'

/** Whole briefs for a page with nothing on it. Each stands for the kind of thing that can be asked. */
export const DESIGN_IDEAS = ['cafe', 'portfolio', 'event', 'product'] as const
/** What to ask for next. A wireframe has no colours, and grows by pages. */
const CHANGES = { html: ['modern', 'form', 'colours', 'phone'], package: ['form', 'questions', 'menu', 'app'] } as const

/** The designer's chat before anything was said in it. */
export const DesignStarters = ({ blank, kind, onSend }: {
  blank: boolean; kind: keyof typeof CHANGES; onSend: (message: string) => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  return <div className="p-3">
    <div className="admin-card flex flex-col gap-4 p-3 text-sm text-[color:var(--tx2)]">
      <p>{t(blank ? 'htmlWorkbench.agent.emptyPage' : 'htmlWorkbench.agent.empty')}</p>
      <ConversationStarters label={t('htmlWorkbench.starters.label')} onSelect={onSend}
        starters={blank
          ? DESIGN_IDEAS.map((idea) => ({
            label: t(`htmlWorkbench.starters.ideas.${idea}`), message: t(`htmlWorkbench.starters.briefs.${idea}`),
          }))
          : CHANGES[kind].map((change) => ({ label: t(`htmlWorkbench.starters.changes.${change}`) }))} />
      <p className="text-xs text-[color:var(--tx3)]">{t('htmlWorkbench.agent.privacy')}</p>
    </div>
  </div>
}
