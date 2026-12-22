import { useTranslation } from 'react-i18next'

import { getBaseUrl } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { CopyField } from '../../shared/CopyField'
import { Section } from '../../shared/PageBody'

export const GUIDE_HREF = 'https://nessie.works/docs/connect'

/**
 * The address this deployment's MCP server answers on. It is the API's
 * origin, resolved the way the admin's own requests resolve it: the public URL
 * when the build declares one, else the API base URL, else this page's origin
 * (a same-origin build, where the API sits behind the admin's host).
 */
export const mcpServerAddress = (): string =>
  `${(import.meta.env?.VITE_API_PUBLIC_URL?.trim().replace(/\/$/, '') || getBaseUrl() || window.location.origin)}/mcp`

/**
 * How to connect ChatGPT, Claude or Claude Code to Nessie, on the page that
 * then lists what was connected. ChatGPT and Claude both sign in through the
 * approval screen and register themselves, so the address is all a person
 * copies; the step-by-step lives on nessie.works, where it can follow the
 * apps' menus as they move.
 */
export const ConnectAiApps = () => {
  const { t } = useTranslation('settingsConnections')
  const address = mcpServerAddress()
  return (
    <Section description={t('pairedAgents.connectApps.description')} title={t('pairedAgents.connectApps.title')}>
      <CopyField label={t('pairedAgents.connectApps.address')} value={address} />
      <ul className="grid list-disc gap-1.5 pl-5 text-sm text-[color:var(--tx2)]">
        <li>{t('pairedAgents.connectApps.chatgpt')}</li>
        <li>{t('pairedAgents.connectApps.claude')}</li>
      </ul>
      <CopyField
        label={t('pairedAgents.connectApps.claudeCode')}
        value={`claude mcp add --transport http nessie ${address}`}
      />
      <p>
        <a className="inline-flex items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline" href={GUIDE_HREF}
          rel="noreferrer" target="_blank">
          {t('pairedAgents.connectApps.guide')}
          <Icon name="arrowUpRight" size="sm" />
        </a>
      </p>
    </Section>
  )
}
