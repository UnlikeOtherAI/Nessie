import { useTranslation } from 'react-i18next'
import { GUIDE_HREF, mcpServerAddress } from '../../../components/features/paired-agents/ConnectAiApps'
import { useOrganizationPrograms } from '../../../components/features/paired-agents/OrganizationProgramsSection'
import type { PairedAgentRow } from '../../../components/features/paired-agents/PairedAgentsTable'
import { useProgramList } from '../../../components/features/paired-agents/ProgramsSignedInAsYou'
import {
  credentialLifecycle, describeScopes, formatCredentialDate, formatLastUsed,
} from '../../../components/features/paired-agents/paired-agent-presentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { adminProgramPath, type useSecurityPage } from '../../settings/SecurityPage'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { Authorize, Pair } from './SecurityConsent'

type List = ReturnType<typeof useProgramList>
type Company = ReturnType<typeof useOrganizationPrograms>

function useProgramRows(model: List | Company, org: boolean, rows: PairedAgentRow[],
  detailPath: (id: string) => string) {
  const { t, i18n } = useTranslation('settings')
  const navigate = useOpenRoute()
  const { state } = useAdminList()
  const prefix = org ? 'org-' : 'personal-'
  const { credentials, revoke, setActionError } = model
  const pending = state(credentials, t('pairedAgents.loadFailed'), prefix)
  if (pending) return pending
  const items: AdminItem[] = []
  for (const row of rows) {
    const status = credentialLifecycle(row)
    const updated = formatLastUsed(row.lastUsedAt, i18n.language, t)
    const date = formatCredentialDate(row.revokedAt ?? row.expiresAt, i18n.language)
    const owner = row.user && t('pairedAgents.worksAs', { name: row.user.displayName })
    const teams = row.allTeams ? t('pairedAgents.allTeams') : row.teams?.map(team => team.name).join(', ')
    items.push({ id: prefix + row.id, kind: 'row', label: row.label,
      detail: [owner, describeScopes(row.scopes, t), teams].filter(Boolean).join(' · '),
      meta: [t('pairedAgents.lifecycle.' + status), updated, t(row.revokedAt
        ? 'pairedAgents.revoked' : 'pairedAgents.expires') + ' ' + date].join(' · '),
      run: () => void navigate(detailPath(row.id)),
      choices: status === 'active' && !revoke.isPending ? [
        { id: 'revoke', label: t('pairedAgents.revoke'), danger: true, run: () => {
          setActionError(null)
          revoke.mutate(row.id, { onError: cause => setActionError(formErrorMessage(cause, t('pairedAgents.revokeFailed'))) })
        } },
      ] : undefined })
  }
  return items
}

const companyProgramPath = (id: string) => '/admin/security/programs/' + id
const ownProgramPath = (id: string) => '/settings/security/programs/' + id

export function SecurityPrograms({ frame, model, organisation }: {
  frame: AccountFrame; model: ReturnType<typeof useSecurityPage>; organisation: boolean
}) {
  const { t: common } = useTranslation('common')
  const { pairing, authorizing } = model
  const list = useProgramList({ authorize: authorizing.linked, hasAuthorizationLink: authorizing.hasLink,
    linked: pairing.linked, onAuthorizeOffered: authorizing.onOffered, onLinkedOffered: pairing.onOffered })
  const { t, preference, update, pagination: pages, actionError } = list
  const { footer } = useAdminList()
  const entries = useProgramRows(list, false, pages.pageRows, organisation ? adminProgramPath : ownProgramPath)
  const items = [...frame.items]
  const enabled = preference.data?.enabled
  if (enabled !== undefined) items.push({ id: 'inherit', kind: 'switchRow', checked: enabled,
    label: t('pairedAgents.inheritanceTitle'), detail: t('pairedAgents.inheritanceDescription'),
    run: update.isPending || preference.isFetching ? undefined : () => update.mutate(!enabled) })
  if (preference.isError || update.isError) items.push({ id: 'inherit-error', kind: 'notice', tone: 'danger',
    label: t('pairedAgents.inheritanceError') })
  items.push({ id: 'programs', kind: 'row', label: t('pairedAgents.programsSignedInAsYou'),
    detail: t('pairedAgents.pairDescription') },
  { id: 'pair', kind: 'button', primary: true, label: t('pairedAgents.pairAgent'), run: () => list.setPairOpen(true) })
  if (actionError) items.push({ id: 'action', kind: 'notice', tone: 'danger', label: actionError })
  if (!entries.length) items.push({ id: 'empty', kind: 'empty', label: t('pairedAgents.nothingPairedDescription') })
  items.push(...entries)
  if (pages.total) items.push(...footer({ ...pages, onPageChange: pages.setPage, onPageSizeChange: pages.setPageSize,
    label: t('pairedAgents.range', { start: pages.rangeStart, end: pages.rangeEnd, total: pages.total }) }, true))
  const address = mcpServerAddress()
  const copy = { copy: common('copy'), copied: common('copied') }
  items.push({ id: 'guide', kind: 'row', label: t('pairedAgents.connectApps.title'),
    detail: t('pairedAgents.connectApps.description') },
  { id: 'address', kind: 'code', label: t('pairedAgents.connectApps.address'), value: address, ...copy },
  { id: 'steps', kind: 'row', label: t('pairedAgents.connectApps.chatgpt'), detail: t('pairedAgents.connectApps.claude') },
  { id: 'command', kind: 'code', label: t('pairedAgents.connectApps.claudeCode'),
    value: 'claude mcp add --transport http nessie ' + address, ...copy },
  { id: 'docs', kind: 'button', label: t('pairedAgents.connectApps.guide'), run: () => void openExternalUrl(GUIDE_HREF) })
  const content = { ...frame, items }
  if (organisation && model.administers) return <CompanyPrograms frame={content} list={list} />
  return <Dialogs frame={content} list={list} />
}

function CompanyPrograms({ frame, list }: { frame: AccountFrame; list: List }) {
  const model = useOrganizationPrograms()
  const { t, actionError, settings, setting, allowed, writeSetting, setAllowed, credentials, rows, pageRows,
    page, pageSize, totalPages, rangeStart, rangeEnd, setRequestedPage, setPageSize } = model
  const { state, footer } = useAdminList()
  const entries = useProgramRows(model, true, pageRows, companyProgramPath)
  const items: AdminItem[] = [...frame.items, { id: 'org', kind: 'row', label: t('pairedAgents.orgListTitle'),
    detail: t('pairedAgents.organizationIntro') }]
  const pending = state(settings, t('pairedAgents.loadFailed'), 'policy-')
  if (pending) items.push(...pending)
  else items.push({ id: 'allow', kind: 'switchRow', label: t('pairedAgents.allowPairing'), checked: allowed,
    detail: t(allowed ? 'pairedAgents.organizationPairingAllowed' : 'pairedAgents.organizationPairingUnavailable'),
    run: !setting?.canEdit || writeSetting.isPending || settings.isFetching ? undefined : () => setAllowed(!allowed) })
  if (actionError) items.push({ id: 'org-error', kind: 'notice', tone: 'danger', label: actionError })
  if (credentials.data?.discoveryComplete === false) items.push({ id: 'incomplete', kind: 'notice', tone: 'warning',
    label: t('pairedAgents.discoveryIncomplete') })
  if (!entries.length) items.push({ id: 'org-empty', kind: 'empty', label: t('pairedAgents.emptyOrganization') })
  items.push(...entries)
  if (rows.length > pageSize) items.push(...footer({ page, pageCount: totalPages, pageSize, canPrevious: page > 0,
    canNext: page < totalPages - 1, label: t('pairedAgents.range', { start: rangeStart, end: rangeEnd, total: rows.length }),
    onPageChange: setRequestedPage, onPageSizeChange: value => { setPageSize(value); setRequestedPage(0) },
  }, true).map(item => ({ ...item, id: 'org-' + item.id })))
  return <Dialogs frame={{ ...frame, items }} list={list} />
}

function Dialogs({ frame, list }: { frame: AccountFrame; list: List }) {
  if (list.authorizeRequest) return <Authorize key={list.authorizeRequest} frame={frame}
    requestId={list.authorizeRequest}
    onClose={() => list.setAuthorizeRequest(null)} />
  if (list.pairOpen) return <Pair frame={frame} initialCode={list.offeredCode ?? undefined}
    onClose={() => { list.setPairOpen(false); list.setOfferedCode(null) }} />
  return <AdminContent {...frame} />
}
