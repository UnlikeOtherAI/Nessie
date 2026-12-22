import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useClientPagination } from '../../../facades/pagination/useClientPagination'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { Switch } from '../../primitives/Switch'
import { SettingsRow } from '../../shared/SettingsRows'
import { FormError } from '../../shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Section } from '../../shared/PageBody'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { createListPageStore } from '../../shared/list-page-state'
import {
  useAgentAccessCredentials,
  useMcpAccessInheritance,
  useAgentAuthorizationInProgress,
  useRevokeAgentAccessCredential,
} from '../../../facades/agent-access/hooks'
import type { IntentValue } from '../../../navigation/intent'
import { AuthorizeProgramDialog } from './AuthorizeProgramDialog'
import { ConnectAiApps } from './ConnectAiApps'
import { PairAgentDialog } from './PairAgentDialog'
import { PairedAgentsTable } from './PairedAgentsTable'

const pairedAgentsListStore = createListPageStore()

/**
 * Programs signed in as you — lending your account to a program, and taking
 * it back. A section of Security, beside the sessions and the password, because
 * a paired program is one more thing that holds your login.
 *
 * It was a page called "Agent access" and could not be read: four other
 * surfaces use "agent access" to mean *which of our own agents may reach this
 * resource*, and here it meant the inverse. So it names the interaction — you
 * pair a program, the way you pair a phone — and the products doing the
 * pairing, because "Claude Code, Codex" says what this is faster than any
 * abstract noun will.
 *
 * The list leads and pairing is the dialog behind its one action: most arrivals
 * never type anything, because the program prints a link that carries the code.
 */
export function useProgramList({ authorize, hasAuthorizationLink, linked, onAuthorizeOffered, onLinkedOffered }: {
  authorize: IntentValue; hasAuthorizationLink: boolean; linked: IntentValue
  onAuthorizeOffered: (serial: number) => void; onLinkedOffered: (serial: number) => void
}) {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { preference, update } = useMcpAccessInheritance()
  const credentials = useAgentAccessCredentials()
  const revoke = useRevokeAgentAccessCredential()
  const [actionError, setActionError] = useState<string | null>(null)
  const [pairOpen, setPairOpen] = useState(false)

  // `?code=` is the program's own verification link, a consumed intent of
  // `/settings/security`. It opens the pairing dialog on the decision and
  // leaves the address at once: the code is single use, and a reload could
  // only fail. The dialog is offered it until it closes, so opening "Pair an
  // agent" later starts from an empty code.
  const [offeredCode, setOfferedCode] = useState<string | null>(null)
  useEffect(() => {
    if (!linked.value) return
    setOfferedCode(linked.value)
    setPairOpen(true)
    onLinkedOffered(linked.serial)
  }, [linked.serial, linked.value, onLinkedOffered])

  // `?authorize=` is the same kind of arrival from a program that can open a
  // browser: it opens that program's sign-in decision, offered once.
  const [authorizeRequest, setAuthorizeRequest] = useState<string | null>(null)
  useEffect(() => {
    if (!authorize.value) return
    setAuthorizeRequest(authorize.value)
    onAuthorizeOffered(authorize.serial)
  }, [authorize.serial, authorize.value, onAuthorizeOffered])

  // An approval adding further teams switches into each, which remounts the
  // admin; the server's record of it is what reopens the screen, once.
  // A linked request already owns this visit, even after the link was
  // consumed. A late resume response could otherwise reopen it after Done.
  const inProgress = useAgentAuthorizationInProgress(!hasAuthorizationLink)
  const resumed = useRef(false)
  useEffect(() => {
    // Only this mount's own answer: a cached one from the team just left can
    // name an approval that has since finished.
    const requestId = inProgress.isFetchedAfterMount ? inProgress.data?.requestId : null
    if (!requestId || resumed.current || hasAuthorizationLink) return
    resumed.current = true
    setAuthorizeRequest(requestId)
  }, [hasAuthorizationLink, inProgress.data?.requestId, inProgress.isFetchedAfterMount])

  const rows = credentials.data?.credentials ?? []
  const pagination = useClientPagination(rows, 'personal-programs', pairedAgentsListStore)

  return { t, navigate, settingsPath, preference, update, credentials, revoke, actionError, setActionError,
    pairOpen, setPairOpen, offeredCode, setOfferedCode, authorizeRequest, setAuthorizeRequest, rows, pagination }
}

export const ProgramsSignedInAsYou = ({
  actions, authorize, detailPath, hasAuthorizationLink, host, linked, onAuthorizeOffered, onLinkedOffered, organisation,
}: {
  actions?: PageHeaderAction[]
  /** `?authorize=`, a program signing in through OAuth (ChatGPT, Claude). */
  authorize: IntentValue
  /** Where one of the person's own credentials opens; absent, its page in Your settings. */
  detailPath?: (credentialId: string) => string
  hasAuthorizationLink: boolean
  host: SettingsTabHostProps
  /** What the organisation's administrators see under their own programs: everybody's. */
  organisation?: ReactNode
  /** `?code=`, an agent's device-code verification link. */
  linked: IntentValue
  onAuthorizeOffered: (serial: number) => void
  onLinkedOffered: (serial: number) => void
}) => {
  const { t, navigate, settingsPath, preference, update, credentials, revoke, actionError, setActionError,
    pairOpen, setPairOpen, offeredCode, setOfferedCode, authorizeRequest, setAuthorizeRequest, rows,
    pagination } = useProgramList({
    authorize, hasAuthorizationLink, linked, onAuthorizeOffered, onLinkedOffered,
  })
  return (
    <SettingsPanel
      actions={actions}
      host={host}
      title={t('pairedAgents.programsSignedInAsYou')}
      footer={(
        <PaginationFooter
          canNext={pagination.canNext}
          canPrevious={pagination.canPrevious}
          label={rows.length === 0 ? t('pairedAgents.nothingPaired') : t('pairedAgents.range', { start: pagination.rangeStart, end: pagination.rangeEnd, total: rows.length })}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          page={pagination.page}
          pageCount={pagination.pageCount}
          pageSize={pagination.pageSize}
        />
      )}
    >
      {preference.data ? (
        <SettingsRow
          description={t('pairedAgents.inheritanceDescription')}
          title={t('pairedAgents.inheritanceTitle')}
        >
          <Switch checked={preference.data.enabled} disabled={update.isPending}
            label={t('pairedAgents.inheritanceTitle')} onChange={enabled => update.mutate(enabled)} />
        </SettingsRow>
      ) : null}
      {preference.isError || update.isError ? <FormError>{t('pairedAgents.inheritanceError')}</FormError> : null}
      <Section
        actions={(
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setPairOpen(true)}
            type="button"
          >
            <Icon className="h-3 w-3" name="plus" size="xs" />
            {t('pairedAgents.pairAgent')}
          </button>
        )}
        description={t('pairedAgents.pairDescription')}
        title={t('pairedAgents.programsSignedInAsYou')}
      >
        <FormError>{actionError}</FormError>

        <PairedAgentsTable
          credentials={pagination.pageRows}
          emptyMessage={t('pairedAgents.nothingPairedDescription')}
          isLoading={credentials.isPending}
          onOpen={(credentialId) => void navigate(detailPath
            ? detailPath(credentialId) : settingsPath(`/settings/security/programs/${credentialId}`))}
          onRevoke={(credentialId) => {
            setActionError(null)
            revoke.mutate(credentialId, {
              onError: (error) => setActionError(formErrorMessage(error, t('pairedAgents.revokeFailed'))),
            })
          }}
          revokePending={revoke.isPending}
          showOwner={false}
        />

        {authorizeRequest ? (
          <AuthorizeProgramDialog
            key={authorizeRequest}
            onClose={() => setAuthorizeRequest(null)}
            requestId={authorizeRequest}
          />
        ) : null}

        <PairAgentDialog
          {...(offeredCode ? { initialCode: offeredCode } : {})}
          onClose={() => {
            setPairOpen(false)
            setOfferedCode(null)
          }}
          open={pairOpen}
        />
      </Section>

      <ConnectAiApps />
      {organisation ? <div className="mt-8">{organisation}</div> : null}
    </SettingsPanel>
  )
}
