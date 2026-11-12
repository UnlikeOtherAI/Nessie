import { Trans, useTranslation } from 'react-i18next'

import { getBaseUrl } from '../../../lib/api-client'
import { Icon } from '../../primitives/icons'
import { CopyField } from '../../shared/CopyField'
import { GuideLink } from '../../shared/GuideLink'
import { SetupStep } from '../../shared/SetupStep'

/** The written guide for connecting a program, on nessie.works. */
export const CONNECT_PROGRAM_GUIDE_URL = 'https://nessie.works/docs/connect'

/**
 * The address this deployment's MCP server answers on. It is the API's
 * origin, resolved the way the admin's own requests resolve it: the public URL
 * when the build declares one, else the API base URL, else this page's origin
 * (a same-origin build, where the API sits behind the admin's host).
 */
export const mcpServerAddress = (): string =>
  `${(import.meta.env?.VITE_API_PUBLIC_URL?.trim().replace(/\/$/, '') || getBaseUrl() || window.location.origin)}/mcp`

const strong = <strong className="text-[color:var(--tx)]" />

/**
 * How a program gets connected, as the two things a person does: give the
 * program Nessie's address, then allow it on the screen it opens here. It is
 * the Programs tab's first-time state, where somebody who has connected
 * nothing reads it instead of an empty table, and it follows the list for
 * somebody who has (docs/standards/setup-flows.md).
 *
 * Most programs never need a code, so the code is the second step's
 * exception and not the way in. The step-by-step for each program lives on
 * nessie.works, where it can follow those programs' menus as they move.
 */
export const ConnectProgramGuide = ({ onConnect }: {
  /**
   * Opens the flow's dialog. Left out where the section's own action already
   * does, so the page never shows the same button twice.
   */
  onConnect?: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const address = mcpServerAddress()
  return (
    <div className="grid gap-8" data-testid="connect-program-guide">
      <SetupStep number={1} testId="connect-program-step-1" title={t('pairedAgents.guide.add.title')}>
        <p className="max-w-2xl text-sm text-[color:var(--tx2)]">{t('pairedAgents.guide.add.text')}</p>
        <CopyField className="max-w-2xl" label={t('pairedAgents.guide.add.address')} value={address} />
        <ul className="grid max-w-2xl list-disc gap-1.5 pl-5 text-sm text-[color:var(--tx2)]">
          {(['chatgpt', 'claude'] as const).map((program) => (
            <li key={program}>
              <Trans components={{ strong }} i18nKey={`pairedAgents.guide.add.${program}`} ns="settingsConnections" />
            </li>
          ))}
        </ul>
        <CopyField
          className="max-w-2xl"
          label={t('pairedAgents.guide.add.claudeCode')}
          value={`claude mcp add --transport http nessie ${address}`}
        />
        {/* The lead names Codex, so its command is here too; what follows it is in the guide, as for Claude Code. */}
        <CopyField
          className="max-w-2xl"
          label={t('pairedAgents.guide.add.codex')}
          value={`codex mcp add nessie --url ${address}`}
        />
        <p>
          <GuideLink href={CONNECT_PROGRAM_GUIDE_URL} testId="connect-program-guide-link">
            {t('pairedAgents.guide.add.guide')}
          </GuideLink>
        </p>
      </SetupStep>

      <SetupStep number={2} testId="connect-program-step-2" title={t('pairedAgents.guide.allow.title')}>
        <p className="max-w-2xl text-sm text-[color:var(--tx2)]">
          <Trans components={{ strong }} i18nKey="pairedAgents.guide.allow.text" ns="settingsConnections" />
        </p>
        {onConnect ? (
          <div>
            <button className="admin-button admin-button-secondary" onClick={onConnect} type="button">
              <Icon name="plus" size="sm" />
              {t('pairedAgents.connectProgram')}
            </button>
          </div>
        ) : null}
      </SetupStep>
    </div>
  )
}
