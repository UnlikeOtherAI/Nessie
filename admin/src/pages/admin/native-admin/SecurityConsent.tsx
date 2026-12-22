import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthorization } from '../../../components/features/paired-agents/AuthorizeProgramDialog'
import { useMailboxChoices } from '../../../components/features/paired-agents/MailboxChoices'
import { usePairAgent } from '../../../components/features/paired-agents/PairAgentDialog'
import { pendingTeamLabel } from '../../../components/features/paired-agents/authorization-team-steps'
import {
  formatCredentialDate, hasMailScope, mailboxProviderLabel,
} from '../../../components/features/paired-agents/paired-agent-presentation'
import { useIsSuperAdmin } from '../../../components/shared/SuperAdminGate'
import type { PendingAgentAuthorization, PendingAgentOAuthAuthorization } from '../../../facades/agent-access/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { activeTeam } from '../../../lib/teams'
import { userDisplayLabel } from '../../../lib/user-display-label'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Device = ReturnType<typeof usePairAgent>
type OAuth = ReturnType<typeof useAuthorization>
type Base = { frame: AccountFrame; onClose: () => void }

function useConsent(model: Device | OAuth, requestKey: string, busy: boolean): AdminItem[] {
  const { i18n, t } = useTranslation('settings')
  const { me, selection, chooseAllTeams, allTeams, teamAvatar, mailboxes, setMailboxes, pending } = model
  const { eligible, approvals, granted, grantedApprovals, individual, onModeChange, onApprovalChange,
    onGrantedChange } = selection
  const elevated = useIsSuperAdmin()
  const { state } = useAdminList()
  const progress = 'stepping' in model && model.stepping
  const showDecision = !!pending.data && !progress && !pending.isError && !('decided' in model && model.decided)
  const showMail = showDecision && hasMailScope(granted) || 'choosingMail' in model && model.choosingMail
  const { team, choices } = useMailboxChoices({
    onSelectedChange: setMailboxes, requestKey, selected: mailboxes,
  }, showMail)
  const items: AdminItem[] = []
  const toggle = (id: string, label: string, checked: boolean, action: () => void, detail?: string) =>
    items.push({ id, label, kind: 'switchRow', checked, run: busy ? undefined : action, detail })
  if (showDecision && pending.data) {
    const data: PendingAgentAuthorization | PendingAgentOAuthAuthorization = pending.data
    const { clientName } = data
    const name = me && userDisplayLabel(me.user.displayName)
    items.push({ id: 'program', kind: 'row', label: clientName + (data.lastsWhileUsed
      ? t('pairedAgents.wantsToWorkWhileUsed') : t('pairedAgents.wantsToWorkUntil', {
        date: formatCredentialDate(data.credentialExpiresAt, i18n.language),
      })), detail: name && team ? t('pairedAgents.worksInTeam', { name, team }) : undefined },
    { id: 'verify', kind: 'notice', tone: 'warning', label: 'redirectHost' in data
      ? t('pairedAgents.verifyRedirect', { host: data.redirectHost }) : t('pairedAgents.verifyClient') })
    if ('resourceTeamId' in data && data.resourceTeamId) items.push({ id: 'single', kind: 'notice',
      label: t('pairedAgents.singleTeam', { team: data.resourceTeamId }) })
    else {
      toggle('all-teams', t('pairedAgents.allTeams'), allTeams, () => chooseAllTeams(!allTeams),
        allTeams ? undefined : t('pairedAgents.singleTeam', { team: activeTeam(me)?.label ?? me?.context.teamId }))
      if (allTeams) items.push({ id: 'all-warning', kind: 'notice', tone: 'warning', label: t('pairedAgents.allTeamsWarning') })
      else if (model.otherTeamCount > 0) items.push({ id: 'excluded-teams', kind: 'row',
        label: t('pairedAgents.otherTeamsExcluded', { count: model.otherTeamCount }) })
    }
    if (!approvals.length) toggle('all', t('pairedAgents.allRequested'), !individual,
      () => onModeChange(individual), t('pairedAgents.chooseIndividually'))
    const standard = eligible.filter(scope => granted.includes(scope))
    if ((individual || approvals.length) && eligible.length) {
      const all = standard.length === eligible.length
      items.push({ id: 'choose', kind: 'button', disabled: busy, label: t(all ? 'pairedAgents.clearAll' : 'pairedAgents.tickAll'),
        run: () => onGrantedChange(all ? [] : eligible) })
      for (const scope of eligible) {
        const checked = standard.includes(scope)
        const detail = [t('pairedAgents.scopes.' + scope + '.detail'),
          scope === 'agents_write' && elevated && t('pairedAgents.superUserTemplates')].filter(Boolean).join(' ')
        toggle('scope-' + scope, t('pairedAgents.scopes.' + scope + '.label'), checked, () => {
          onGrantedChange(checked ? standard.filter(held => held !== scope) : [...standard, scope])
        }, detail)
      }
    } else if (eligible.length) {
      items.push({ id: 'permissions', kind: 'row', label: t('pairedAgents.ableTo'),
        detail: eligible.map(scope => t('pairedAgents.scopes.' + scope + '.label')).join(t('pairedAgents.scopeSummary.separator')) })
    }
    for (const scope of approvals) {
      const held = grantedApprovals.includes(scope)
      toggle('approval-' + scope, t('pairedAgents.scopes.' + scope + '.label'), held,
        () => onApprovalChange(scope, !held), t('pairedAgents.scopes.' + scope + '.detail'))
    }
    const choice = teamAvatar.choice
    if (choice) toggle('avatar', t('pairedAgents.teamAvatar.label'), choice.checked, () => choice.onChange(!choice.checked),
      t('pairedAgents.teamAvatar.detail', { program: clientName, team: choice.team, organization: choice.organization }))
  }
  if (showMail) {
    items.push({ id: 'mail', kind: 'row', label: t('pairedAgents.mail.chooseTitle', { team }) },
      { id: 'mail-warning', kind: 'notice', tone: 'warning',
        label: t('pairedAgents.mail.automatic') + ' ' + t('pairedAgents.mail.retention') })
    const loading = state(choices, t('pairedAgents.mail.loadFailed'), 'mail-')
    if (loading) items.push(...loading)
    else if (!choices.data?.length) items.push({ id: 'none', kind: 'empty', label: t('pairedAgents.mail.noneToChoose', { team }) })
    else choices.data.forEach((choice, index) => {
      const { selectionToken, label, address, source, scope } = choice
      const checked = mailboxes.includes(selectionToken)
      toggle('mail-' + index, label, checked,
        () => setMailboxes(checked
          ? mailboxes.filter(token => token !== selectionToken) : [...mailboxes, selectionToken]),
        [mailboxProviderLabel(source, t), address !== label && address,
          t(scope === 'personal' ? 'pairedAgents.mail.personal' : 'pairedAgents.mail.shared')].filter(Boolean).join(' · '))
    })
    items.push({ id: 'later', kind: 'notice', label: t('pairedAgents.mail.later') + ' ' + t('pairedAgents.mail.clientsHistory') })
  }
  return items
}

function decisions(model: Device | OAuth, busy: boolean): AdminItem[] {
  const { t, tenantReady, granted, submit } = model
  const items: AdminItem[] = []
  if (!tenantReady) items.push({ id: 'context', kind: 'notice', tone: 'warning', label: t('pairedAgents.chooseContext') })
  items.push({ id: 'deny', kind: 'button', disabled: busy, label: t('pairedAgents.dontAllow'), run: () => submit(false) },
    { id: 'approve', kind: 'button', primary: true, disabled: busy || !tenantReady || !granted.length,
      label: t(busy ? 'pairedAgents.connecting' : 'pairedAgents.allow'), run: () => submit(true) })
  return items
}

export function Pair({ frame, initialCode, onClose }: Base & { initialCode?: string }) {
  const model = usePairAgent({ initialCode, onClose, open: true })
  const { t, complete, code, setCode, canReview, decided, decide, pending, actionError } = model
  const [invalid, setInvalid] = useState(false)
  const busy = decide.isPending
  const close = () => { if (!busy) model.close() }
  const controls = useConsent(model, 'device:' + code, busy)
  const items: AdminItem[] = []
  if (decided) items.push({ id: 'decision', kind: 'notice', tone: 'success',
    label: t(decided === 'allowed' ? 'pairedAgents.allowed' : 'pairedAgents.refused') })
  else if (canReview) {
    items.push(...controls)
    if (actionError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: actionError })
    items.push(...decisions(model, busy || pending.isFetching))
  } else if (complete && pending.isFetching) items.push({ id: 'loading', kind: 'loading' })
  else {
    items.push({ id: 'intro', kind: 'notice', label: t('pairedAgents.dialogDescription') },
      { id: 'code', kind: 'secret', form: 'pair', required: true, label: t('pairedAgents.code'),
        error: invalid || pending.isError || !!code && !complete ? t('pairedAgents.invalidCode') : undefined },
      { id: 'review', kind: 'submit', form: 'pair', primary: true, label: t('pairedAgents.reviewCode'), run: values => {
        const next = (values.code ?? '').trim().toUpperCase().replace(/[- ]/g, '')
        const valid = /^[A-Z0-9]{8}$/.test(next)
        setInvalid(!valid)
        if (!valid) return
        if (next === code) void pending.refetch()
        else { model.chooseAllTeams(false); model.setActionError(null); setCode(next) }
      } })
  }
  items.push({ id: 'close', kind: 'button', disabled: busy, label: t(decided ? 'pairedAgents.done' : 'common.cancel'), run: close })
  return <AdminContent {...frame} sheet={{ title: t('pairedAgents.pair'), items, close }} />
}

export function Authorize({ frame, requestId, onClose }: Base & { requestId: string }) {
  const model = useAuthorization({ requestId, onClose })
  const { t, busy, pending, handoff, returnToProgram, progress, steps, actionError } = model
  const controls = useConsent(model, requestId, busy)
  const items: AdminItem[] = []
  const locked = handoff ? handoff.status === 'opening' : busy
  const close = () => { if (!locked) onClose() }
  if (handoff) {
    const host = new URL(handoff.url, window.location.href).host
    const failed = handoff.status === 'failed'
    items.push({ id: 'return', kind: 'notice', tone: failed ? 'danger' : undefined,
      label: t(failed ? 'pairedAgents.returnFailed' : handoff.status === 'sent'
        ? 'pairedAgents.returnSent' : 'pairedAgents.returning', { host }) })
    if (failed) items.push({ id: 'callback', kind: 'button', label: t('pairedAgents.openCallback', { host }),
      run: () => void returnToProgram(handoff.url) })
  } else if (progress) items.push(...progressItems(model, controls))
  else if (pending.isError) items.push({ id: 'invalid', kind: 'notice', tone: 'danger',
    label: t('pairedAgents.invalidAuthorization') })
  else if (pending.data) {
    items.push({ id: 'intro', kind: 'notice', label: t('pairedAgents.authorizeDescription') }, ...controls)
    if (actionError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: actionError })
    items.push(...decisions(model, busy || pending.isFetching))
  } else items.push({ id: 'loading', kind: 'loading' })
  if (!progress || handoff || steps.state.kind === 'failed') items.push({
    id: 'close', kind: 'button', disabled: locked, label: t('pairedAgents.done'), run: close,
  })
  return <AdminContent {...frame} sheet={{ title: t('pairedAgents.authorizeTitle'), close, items }} />
}

function progressItems(model: OAuth, controls: AdminItem[]) {
  const { me, t, pending, progress, steps, mailboxes, allTeams } = model
  const { state } = steps
  const items: AdminItem[] = []
  if (!progress || !pending.data) return items
  items.push({ id: 'adding', kind: 'row', label: t('pairedAgents.addingTeams', { client: pending.data.clientName }) })
  progress.recorded.forEach((team, index) => items.push({ id: 'added-' + index, kind: 'row', label: team.name,
    meta: t('pairedAgents.teamAdded') }))
  progress.remaining.forEach((team, index) => items.push({ id: 'waiting-' + index, kind: 'row',
    label: pendingTeamLabel(me, team), meta: t('pairedAgents.teamWaiting') }))
  if (state.kind === 'failed') items.push({ id: 'error', kind: 'notice', tone: 'danger', label: state.message })
  else if (state.kind === 'choosing-mail' || state.kind === 'blocked') {
    const cancel: AdminItem = { id: 'cancel', kind: 'button', label: t('pairedAgents.cancelConnecting'), run: steps.cancel }
    if (state.kind === 'blocked') {
      const team = pendingTeamLabel(me, state.pending)
      items.push({ id: 'blocked', kind: 'notice', tone: 'danger', label: state.message ?? t('pairedAgents.teamBlocked', { team }) },
        cancel, { id: 'skip', kind: 'button', primary: true, run: () => steps.skip(state.pending),
          label: t(pending.data.allTeams || allTeams ? 'pairedAgents.skipTeamMail' : 'pairedAgents.continueWithout', { team }) })
    } else items.push(...controls, cancel, { id: 'add-team', kind: 'button', primary: true,
      label: t(mailboxes.length ? 'pairedAgents.mail.addTeamWithMail' : 'pairedAgents.mail.addTeamWithoutMail'),
      run: () => steps.addTeam(mailboxes) })
  } else items.push({ id: 'working', kind: 'loading', label: state.kind === 'working' && state.team
    ? t('pairedAgents.openingTeam', { team: state.team }) : t('pairedAgents.connecting') })
  return items
}
