import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { LocalInferenceHostStatus } from '../../../components/features/local-inference/LocalInferenceHostStatus'
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { COMPUTERS_PATH } from '../../../navigation/computers'

/** Local account setup and repair share the same computer controls. */
export const PersonalChatgptSection = ({ executorId, inDialog = false }: {
  executorId?: string; inDialog?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  return <section className="grid gap-3">
    <div>
      <SectionLabel as="h2">{t('localInference.chatgpt.title')}</SectionLabel>
      <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">{t('localInference.personalPlanDisclosure')}</p>
    </div>
    <LocalInferenceHostStatus confirmInDialog={inDialog} executorId={executorId} role="chatgpt"
      empty={<div className="grid gap-2 text-sm text-[color:var(--tx2)]">
        <p>{t('localInference.chatgpt.setup')}</p>
        {!executorId ? <Link className="w-fit text-[color:var(--lnk)] underline" to={COMPUTERS_PATH}>
          {t('localInference.chatgpt.openComputer')}</Link> : null}
      </div>} />
  </section>
}
