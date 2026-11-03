import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { LocalInferenceHostStatus } from './LocalInferenceHostStatus'
import { SectionLabel } from '../../primitives/SectionLabel'
import { COMPUTERS_PATH } from '../../../navigation/computers'
import { useLocalInferenceHosts } from '../../../facades/local-inference/hooks'

/** Local account setup and repair share the same computer controls. Where the
 * server says this deployment cannot connect ChatGPT plans (hosted Nessie), it
 * says so instead of sending the person to a computer that cannot help. */
export const PersonalChatgptSection = ({ executorId, inDialog = false }: {
  executorId?: string; inDialog?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const hosts = useLocalInferenceHosts()
  const unavailable = hosts.data?.chatgptAvailable === false
  return <section className="grid gap-3">
    <div>
      <SectionLabel as="h2">{t('localInference.chatgpt.title')}</SectionLabel>
      {hosts.data ? <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
        {unavailable ? t('localInference.chatgpt.unavailableHere') : t('localInference.personalPlanDisclosure')}
      </p> : null}
    </div>
    {unavailable ? null : <LocalInferenceHostStatus confirmInDialog={inDialog} executorId={executorId} role="chatgpt"
      empty={<div className="grid gap-2 text-sm text-[color:var(--tx2)]">
        <p>{t('localInference.chatgpt.setup')}</p>
        {!executorId ? <Link className="w-fit text-[color:var(--lnk)] underline" to={COMPUTERS_PATH}>
          {t('localInference.openComputer')}</Link> : null}
      </div>} />}
  </section>
}
