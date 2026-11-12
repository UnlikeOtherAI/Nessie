import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { FormError } from '../../shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Icon } from '../../primitives/icons'
import { Section } from '../../shared/PageBody'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { createListPageStore } from '../../shared/list-page-state'
import {
  useAgentAccessCredentials,
  useAgentAuthorizationInProgress,
  useRevokeAgentAccessCredential,
} from '../../../facades/agent-access/hooks'
import type { IntentValue } from '../../../navigation/intent'
import { AuthorizeProgramDialog } from './AuthorizeProgramDialog'
import { ConnectProgramDialog } from './ConnectProgramDialog'
import { ConnectProgramGuide } from './ConnectProgramGuide'
import { PairedAgentsTable } from './PairedAgentsTable'

const pairedAgentsListStore = createListPageStore()

/**
 * Programs signed in as you: connecting a program that works in Nessie as
 * you, and ending it. A tab of Security, beside the devices and the password,
 * because a connected program is one more thing that holds your login. It is
 * the home of this setup flow; every other surface only points here
 * (docs/standards/setup-flows.md).
 *
 * It was a page called "Agent access" and could not be read: four other
 * surfaces use "agent access" to mean *which of our own agents may reach this
 * resource*, and here it meant the inverse. So it names the products doing
 * the connecting, because "ChatGPT, Claude Code" says what this is faster
 * than any abstract noun will.
 *
 * Somebody who has connected nothing reads the two steps where the list would
 * be. Somebody who has lands on their list, with the flow behind its one
 * action and the same steps after it. Most arrivals never type anything: the
 * program opens Nessie on the decision itself.
 */
export const ProgramsSignedInAsYou = ({
  actions, authorize, host, linked, onAuthorizeOffered, onLinkedOffered,
}: {
  actions?: PageHeaderAction[]
  /** `?authorize=`, a program signing in through OAuth (ChatGPT, Claude). */
  authorize: IntentValue
  host: SettingsTabHostProps
  /** `?code=`, a program's own verification link. */
  linked: IntentValue
  onAuthorizeOffered: (serial: number) => void
  onLinkedOffered: (serial: number) => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const credentials = useAgentAccessCredentials()
  const revoke = useRevokeAgentAccessCredential()
  const [actionError, setActionError] = useState<string | null>(null)
  const [connectOpen, setConnectOpen] = useState(false)

  // `?code=` is the program's own verification link, a consumed intent of
  // `/settings/security`. It opens the dialog on the decision and leaves the
  // address at once: the code is single use, and a reload could only fail.
  // The dialog is offered it until it closes, so opening "Connect a program"
  // later starts from an empty code.
  const [offeredCode, setOfferedCode] = useState<string | null>(null)
  useEffect(() => {
    if (!linked.value) return
    setOfferedCode(linked.value)
    setConnectOpen(true)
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
  const inProgress = useAgentAuthorizationInProgress(true)
  const resumed = useRef(false)
  useEffect(() => {
    // Only this mount's own answer: a cached one from the team just left can
    // name an approval that has since finished.
    const requestId = inProgress.isFetchedAfterMount ? inProgress.data?.requestId : null
    if (!requestId || resumed.current || authorize.value) return
    resumed.current = true
    setAuthorizeRequest(requestId)
  }, [authorize.value, inProgress.data?.requestId, inProgress.isFetchedAfterMount])

  const rows = credentials.data?.credentials ?? []
  // Nothing of their own listed, and the list was read: a failed read is not
  // an empty one, and must not show a returning person the first-time steps.
  // The page's body is held until this first read answers (`PageArrival`), so
  // neither state flashes before the other.
  const firstTime = credentials.isSuccess && rows.length === 0

  const [initialState] = useState(pairedAgentsListStore.load)
  const [pageSize, setPageSize] = usePageSizePreference('personal-programs')
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageRows = rows.slice(page * pageSize, page * pageSize + pageSize)

  useEffect(() => {
    pairedAgentsListStore.save({ page })
  }, [page])

  const openConnect = () => setConnectOpen(true)

  return (
    <SettingsPanel
      actions={actions}
      host={host}
      title={t('pairedAgents.programsSignedInAsYou')}
      // A pager with nothing to page is not shown.
      {...(rows.length > 0 ? {
        footer: (
          <PaginationFooter
            canNext={page < totalPages - 1}
            canPrevious={page > 0}
            label={t('pairedAgents.range', {
              start: page * pageSize + 1, end: Math.min((page + 1) * pageSize, rows.length), total: rows.length,
            })}
            onPageChange={setRequestedPage}
            onPageSizeChange={(next) => {
              setPageSize(next)
              setRequestedPage(0)
            }}
            page={page}
            pageCount={totalPages}
            pageSize={pageSize}
          />
        ),
      } : {})}
    >
      {firstTime ? (
        <div className="grid gap-8" data-testid="programs-first-time">
          <div className="grid max-w-2xl gap-1.5 text-sm text-[color:var(--tx2)]">
            <p className="text-base text-[color:var(--tx)]">{t('pairedAgents.guide.lead')}</p>
            <p>{t('pairedAgents.guide.worksAsYou')}</p>
          </div>
          <ConnectProgramGuide onConnect={openConnect} />
        </div>
      ) : (
        <div className="grid gap-10" data-testid="programs-returning">
          <Section
            actions={(
              <button className="admin-button admin-button-primary admin-button-compact" onClick={openConnect}
                type="button">
                <Icon name="plus" size="sm" />
                {t('pairedAgents.connectProgram')}
              </button>
            )}
            description={t('pairedAgents.listDescription')}
            title={t('pairedAgents.programsSignedInAsYou')}
          >
            <FormError>{credentials.isError ? t('pairedAgents.loadFailed') : actionError}</FormError>

            {credentials.isError ? null : (
              <PairedAgentsTable
                credentials={pageRows}
                isLoading={credentials.isPending}
                onOpen={(credentialId) => void navigate(settingsPath(`/settings/security/programs/${credentialId}`))}
                onRevoke={(credentialId) => {
                  setActionError(null)
                  revoke.mutate(credentialId, {
                    onError: (error) => setActionError(formErrorMessage(error, t('pairedAgents.revokeFailed'))),
                  })
                }}
                revokePending={revoke.isPending}
                showOwner={false}
              />
            )}
          </Section>

          {/* The same steps a first-time person reads, after the list. The
              section's action above opens the flow, so the steps do not
              repeat its button. */}
          <Section title={t('pairedAgents.guide.another')}>
            <ConnectProgramGuide />
          </Section>
        </div>
      )}

      {authorizeRequest ? (
        <AuthorizeProgramDialog
          onClose={() => setAuthorizeRequest(null)}
          requestId={authorizeRequest}
        />
      ) : null}

      <ConnectProgramDialog
        {...(offeredCode ? { initialCode: offeredCode } : {})}
        onClose={() => {
          setConnectOpen(false)
          setOfferedCode(null)
        }}
        open={connectOpen}
      />
    </SettingsPanel>
  )
}
