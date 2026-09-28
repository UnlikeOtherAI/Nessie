import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsMetaConnectSession, CommsMetaUnavailableReason } from '@nessie/schemas'
import { Checkbox } from '../../components/primitives/Checkbox'
import { Switch } from '../../components/primitives/Switch'
import { RowList } from '../../components/shared/RowList'
import { useCompleteCommsMetaConnect } from '../../facades/comms/meta'
import { useRedirect } from '../../navigation/redirect'
import { draftKey, useDraft } from '../../navigation/useDraft'

type Provider = 'facebook' | 'instagram'
type Account = CommsMetaConnectSession['pages'][number]['facebook']

type ConnectDraft = {
  /** Only what the person changed; everything else follows availability. */
  ticks: Record<string, boolean>
  teamId: string
  repliesEnabled: boolean
}

const INITIAL: ConnectDraft = { ticks: {}, teamId: '', repliesEnabled: true }

const reviveDraft = (value: unknown): ConnectDraft | null => {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Partial<ConnectDraft>
  if (typeof record.teamId !== 'string' || typeof record.repliesEnabled !== 'boolean') return null
  if (typeof record.ticks !== 'object' || record.ticks === null) return null
  const ticks = Object.fromEntries(Object.entries(record.ticks).filter(([, tick]) => typeof tick === 'boolean'))
  return { ticks, teamId: record.teamId, repliesEnabled: record.repliesEnabled }
}

const tickKey = (pageId: string, provider: Provider) => `${pageId}:${provider}`

/** The accounts another workspace already holds, as `details.accounts` names them. */
const refusedAccounts = (cause: unknown): string[] => {
  if (!(cause instanceof ApiClientError) || cause.code !== 'ACCOUNT_CONNECTED_ELSEWHERE') return []
  const accounts = (cause.details as { accounts?: unknown } | undefined)?.accounts
  if (!Array.isArray(accounts)) return []
  return accounts.flatMap((account: { pageId?: unknown; provider?: unknown }) =>
    typeof account?.pageId === 'string' && (account.provider === 'facebook' || account.provider === 'instagram')
      ? [tickKey(account.pageId, account.provider)] : [])
}

/** A refusal that is about the whole form lands above its buttons. */
const REFUSAL_SENTENCES = new Map([
  ['ACCOUNT_CONNECTED_ELSEWHERE', 'connect.errors.connectedElsewhere'],
  ['ACCOUNT_UNAVAILABLE', 'connect.errors.accountUnavailable'],
  ['PAGE_NOT_DISCOVERED', 'connect.errors.pageNotDiscovered'],
  ['NOTHING_SELECTED', 'connect.errors.nothingSelected'],
  ['TEAM_FORBIDDEN', 'connect.errors.teamForbidden'],
  ['SESSION_NOT_READY', 'connect.errors.sessionNotReady'],
  ['FORBIDDEN', 'connect.errors.forbidden'],
  ['VALIDATION_ERROR', 'connect.errors.validation'],
])

const refusalMessage = (cause: unknown): string =>
  (cause instanceof ApiClientError && cause.code ? REFUSAL_SENTENCES.get(cause.code) : undefined)
    ?? 'connect.errors.failed'

const AccountChoice = ({
  account,
  checked,
  label,
  onChange,
  refused,
}: {
  account: Account
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
  refused: boolean
}) => {
  const { t } = useTranslation('comms')
  const reason: CommsMetaUnavailableReason | null = refused ? 'connected_elsewhere' : account.available ? null : account.reason
  const description = reason
    ? t(`connect.unavailable.${reason}`)
    : account.endpointId ? t('connect.alreadyHere') : undefined
  return (
    <li className="px-3 py-3">
      <Checkbox
        checked={checked}
        description={description}
        disabled={!account.available || refused}
        label={label}
        onChange={onChange}
      />
    </li>
  )
}

/**
 * The accounts Facebook returned, ticked where they can be connected; the
 * team that answers; and whether Nessie sends replies. The choices are a
 * draft, so a reload — or the phone's browser coming back — keeps them.
 */
export const ConnectMetaForm = ({ onCancel, session }: {
  onCancel: () => void
  session: CommsMetaConnectSession
}) => {
  const { t } = useTranslation('comms')
  const { t: tCommon } = useTranslation('common')
  const redirect = useRedirect()
  const complete = useCompleteCommsMetaConnect(session.id)
  const draft = useDraft(draftKey('comms-meta-connect', session.id), {
    initial: INITIAL,
    local: { debounceMs: 300 },
    isEmpty: (value) => Object.keys(value.ticks).length === 0 && !value.teamId && value.repliesEnabled,
    revive: reviveDraft,
  })
  const [refused, setRefused] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState('')
  const { ticks, repliesEnabled } = draft.draft
  const teamId = session.teams.some((team) => team.id === draft.draft.teamId)
    ? draft.draft.teamId : session.teams[0]?.id ?? ''

  const isTicked = (pageId: string, provider: Provider, account: Account): boolean =>
    account.available && !refused.has(tickKey(pageId, provider)) && (ticks[tickKey(pageId, provider)] ?? true)
  const setTick = (pageId: string, provider: Provider, value: boolean) =>
    draft.setDraft((current) => ({ ...current, ticks: { ...current.ticks, [tickKey(pageId, provider)]: value } }))

  const selections = session.pages
    .map((page) => ({
      pageId: page.pageId,
      facebook: isTicked(page.pageId, 'facebook', page.facebook),
      instagram: page.instagram ? isTicked(page.pageId, 'instagram', page.instagram) : false,
    }))
    .filter((selection) => selection.facebook || selection.instagram)
  const count = selections.reduce((sum, selection) =>
    sum + Number(selection.facebook) + Number(selection.instagram), 0)
  const hasInstagram = session.pages.some((page) => page.instagram)
  const noTeam = session.teams.length === 0

  const submit = async () => {
    if (count === 0 || !teamId) return
    setError('')
    try {
      const result = await complete.mutateAsync({ teamId, selections, repliesEnabled })
      draft.clear()
      const first = result.endpoints[0]
      redirect(first ? `/comms/accounts/${encodeURIComponent(first.id)}` : '/comms/accounts')
    } catch (cause) {
      const accounts = refusedAccounts(cause)
      if (accounts.length > 0) setRefused((current) => new Set([...current, ...accounts]))
      else setError(t(refusalMessage(cause)))
    }
  }

  if (noTeam) {
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-[var(--page-gutter)] py-4">
        <p className="text-sm text-[color:var(--tx)]" role="status">{t('connect.noTeam')}</p>
        <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">
          {tCommon('cancel')}
        </button>
      </div>
    )
  }

  // The choices scroll; Connect and Cancel stay in view under them, so the
  // count on Connect answers each tick as it is made.
  return (
    <>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-[var(--page-gutter)] py-4">
        {session.pages.map((page) => (
          <section aria-labelledby={`meta-page-${page.pageId}`} className="space-y-2" key={page.pageId}>
            <h2 className="text-sm font-semibold text-[color:var(--tx)] [overflow-wrap:anywhere]" id={`meta-page-${page.pageId}`}>
              {page.pageName}
            </h2>
            <RowList label={page.pageName}>
              <AccountChoice
                account={page.facebook}
                checked={isTicked(page.pageId, 'facebook', page.facebook)}
                label={t('connect.facebookMessages')}
                onChange={(value) => setTick(page.pageId, 'facebook', value)}
                refused={refused.has(tickKey(page.pageId, 'facebook'))}
              />
              {page.instagram ? (
                <AccountChoice
                  account={page.instagram}
                  checked={isTicked(page.pageId, 'instagram', page.instagram)}
                  label={t('connect.instagramMessages', { username: page.instagram.username })}
                  onChange={(value) => setTick(page.pageId, 'instagram', value)}
                  refused={refused.has(tickKey(page.pageId, 'instagram'))}
                />
              ) : (
                <li className="px-3 py-3 text-sm text-[color:var(--tx3)]">{t('connect.noInstagram')}</li>
              )}
            </RowList>
          </section>
        ))}
        {hasInstagram ? <p className="text-xs text-[color:var(--tx3)]">{t('connect.instagramAccess')}</p> : null}
        {session.teams.length > 1 ? (
          <div className="max-w-sm space-y-1">
            <label className="block text-sm font-semibold text-[color:var(--tx)]" htmlFor="comms-meta-team">{t('connect.team')}</label>
            <select
              className="admin-input w-full"
              id="comms-meta-team"
              onChange={(event) => draft.setDraft((current) => ({ ...current, teamId: event.target.value }))}
              value={teamId}
            >
              {session.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>
        ) : null}
        <div className="space-y-1 border-t border-[color:var(--sep)] pt-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.replies.switch')}</span>
            <Switch
              checked={repliesEnabled}
              label={t('accounts.replies.switch')}
              onChange={(value) => draft.setDraft((current) => ({ ...current, repliesEnabled: value }))}
            />
          </div>
          <p className="text-xs text-[color:var(--tx3)]">{t('connect.repliesHelp')}</p>
        </div>
      </div>
      <div className="shrink-0 space-y-2 border-t border-[color:var(--sep)] px-[var(--page-gutter)] py-3">
        {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button
            className="admin-button admin-button-primary"
            disabled={count === 0 || complete.isPending}
            onClick={() => void submit()}
            type="button"
          >
            {complete.isPending ? t('connect.connecting') : t('connect.submit', { count })}
          </button>
          <button className="admin-button admin-button-secondary" disabled={complete.isPending} onClick={onCancel} type="button">
            {tCommon('cancel')}
          </button>
        </div>
      </div>
    </>
  )
}
