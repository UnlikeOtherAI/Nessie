import { CHATGPT_MANAGE_USAGE_URL } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { computerPath } from '../../../navigation/computers'

/** One source/usage doorway beside private model choices and conversations. */
export const PersonalPlanUsage = ({ computer }: { computer?: { id: string; label: string } }) => {
  const { t } = useTranslation('settingsConnections')
  return <span className="flex flex-wrap items-center gap-x-3 text-xs text-[color:var(--tx2)]">
    <span>{t('localInference.usingChatgptPlan')}</span>
    <a className="inline-flex min-h-11 items-center text-[color:var(--lnk)] underline"
      href={CHATGPT_MANAGE_USAGE_URL} rel="noopener noreferrer" target="_blank">
      {t('localInference.manageChatgptUsage')}
    </a>
    {computer ? <Link className="inline-flex min-h-11 items-center text-[color:var(--lnk)] underline"
      to={computerPath(computer.id)}>{computer.label}</Link> : null}
  </span>
}
