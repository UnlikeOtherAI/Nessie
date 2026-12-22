import type { AutomaticMembershipDomainRecord } from '@nessie/schemas'
import { useAutomaticRules } from '../../../components/features/settings/AutomaticMembershipRulesPanel'
import type { AutomaticMembershipScope } from '../../../facades/automatic-membership/hooks'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Rules = ReturnType<typeof useAutomaticRules>
type Props = AccountFrame & { scope: AutomaticMembershipScope; teamId?: string; highlighted: string | null }

export function AutomaticMembership({ scope, teamId, highlighted, ...frame }: Props) {
  const rules = useAutomaticRules(scope, teamId)
  const { query, t, pending, domainInput, setDomainInput, domainError, setDomainError, error, run, setEnabled,
    setPendingPause, addDomain, submitDomain } = rules
  const { state } = useAdminList()
  const items = [...frame.items]
  const loading = state(query, t('automaticMembership.loadFailed'))
  if (!query.isSuccess) return <AdminContent {...frame} items={[...items, ...loading ?? []]} />
  const { permissions, provisioningEnabled, domains } = query.data
  items.push({ id: 'help', kind: 'notice', label: t('automaticMembership.lede') })
  if (error) items.push({ id: 'failed', kind: 'notice', label: error, tone: 'danger' })
  if (permissions.manageDomains) {
    items.push({ id: 'enabled', kind: 'switchRow', checked: provisioningEnabled,
      label: t('automaticMembership.addPeopleAutomatically'),
      detail: t(provisioningEnabled ? 'automaticMembership.turnOffHelp' : 'automaticMembership.pausedOrganization'),
      run: pending ? undefined : () => provisioningEnabled ? setPendingPause(true)
        : run(setEnabled, { enabled: true }) },
    { id: 'domain', kind: 'field', form: 'domain', label: t('automaticMembership.emailDomain'), value: domainInput,
      detail: t('automaticMembership.domainHelp'), error: domainError, disabled: pending, required: true,
      run: values => { setDomainInput(values.domain ?? ''); setDomainError(undefined) } },
    { id: 'add-domain', kind: 'button', primary: true, disabled: pending, run: () => submitDomain(),
      label: t(addDomain.isPending ? 'automaticMembership.adding' : 'automaticMembership.addDomainTitle') })
  } else if (!provisioningEnabled) items.push({ id: 'paused', kind: 'notice', tone: 'warning',
    label: t('automaticMembership.pausedByAdmin') })
  if (!domains.length) items.push({ id: 'none', kind: 'empty', label: t('automaticMembership.noDomains'),
    detail: t(permissions.manageDomains ? 'automaticMembership.noDomainsOwnerHelp' : 'automaticMembership.noDomainsTeamHelp') })
  const target = domains.find(domain => domain.rules.some(rule => rule.id === highlighted))
  const ordered = target ? [target, ...domains.filter(domain => domain.id !== target.id)] : domains
  for (const domain of ordered) items.push(...domainItems(rules, domain, scope, highlighted))
  return <AdminContent {...frame} items={items} sheet={confirmation(rules)} />
}

function domainItems(rules: Rules, domain: AutomaticMembershipDomainRecord, scope: AutomaticMembershipScope,
  highlighted: string | null): AdminItem[] {
  const { t, query, run, pending, setStatus, setPendingActivate, setPendingRevoke, setTeamRule, setTeams,
    reauthorize, startRun, cancelRun } = rules
  if (!query.isSuccess) return []
  const { permissions: { manageDomains, manageRules }, teamOptions } = query.data
  const { id, status, reconciliation } = domain
  const active = status === 'active'
  const attached = domain.rules.length > 0
  const items: AdminItem[] = [{ id, kind: 'row', label: domain.domain,
    detail: t('automaticMembership.domainStatuses.' + status) }]
  const repair = domain.rules.filter(rule => rule.health === 'needs_reauthorization')
  if (repair.length) items.push({ id: id + '-repair', kind: 'notice', tone: 'warning',
    label: t('automaticMembership.reauthorizationNeeded') })
  for (const rule of repair) items.push({ id: 'repair-' + rule.id, kind: 'button', disabled: pending || !rule.manageable,
    primary: rule.id === highlighted, label: t('automaticMembership.reauthorizeTeam', { team: rule.teamName }),
    run: () => run(reauthorize, { ruleId: rule.id }) })
  if (manageDomains && (active || status === 'verified' || status === 'suspended')) {
    items.push({ id: id + '-active', kind: 'switchRow', checked: active,
      label: t('automaticMembership.addFromDomain', { domain: domain.domain }),
      run: pending ? undefined : () => active ? run(setStatus, { id, status: 'suspended' }) : setPendingActivate(domain) })
  }
  if (status === 'suspended') items.push({ id: id + '-paused', kind: 'notice', tone: 'warning',
    label: t('automaticMembership.pausedNotice') })
  if (manageDomains && (status === 'pending' || status === 'suspended')) items.push(...dnsItems(rules, domain))
  if (scope === 'organization') {
    const teamIds = domain.rules.map(rule => rule.teamId)
    if (!teamOptions.length) items.push({ id: id + '-none', kind: 'empty', label: t('automaticMembership.noTeamsYet'),
      detail: t('automaticMembership.createTeamFirst') })
    else items.push({ id: id + '-teams', kind: 'row', label: t('automaticMembership.teamsToAddPeople') })
    for (const team of teamOptions) {
      const checked = teamIds.includes(team.id)
      items.push({ id: id + '-' + team.id, kind: 'switchRow', label: team.name, checked,
        run: !manageRules || pending ? undefined : () => run(setTeams, {
          id, teamIds: checked ? teamIds.filter(key => key !== team.id) : [...teamIds, team.id],
        }) })
    }
    if (active && attached) {
      const running = reconciliation?.status === 'queued' || reconciliation?.status === 'running'
      if (reconciliation) {
        items.push({ id: id + '-status', kind: 'row',
          label: t('automaticMembership.runStatuses.' + reconciliation.status),
          detail: t('automaticMembership.runSummary', { scanned: reconciliation.scanned, matched: reconciliation.matched,
            granted: reconciliation.granted, skipped: reconciliation.skipped, failed: reconciliation.failed }) })
        if (reconciliation.lastError) items.push({ id: id + '-error', kind: 'notice', tone: 'warning',
          label: reconciliation.lastError })
      }
      if (manageDomains) items.push({ id: id + '-reconcile', kind: 'button', disabled: pending,
        label: t(!reconciliation ? 'automaticMembership.addExistingPeople'
          : running ? 'automaticMembership.stopAdding' : 'automaticMembership.runAgain'),
        run: () => running && reconciliation ? run(cancelRun, { reconciliationId: reconciliation.id })
          : run(startRun, { id }) })
    }
  } else items.push({ id: id + '-team', kind: 'switchRow', checked: attached,
    label: t('automaticMembership.addToTeam', { domain: domain.domain }),
    detail: t(attached ? 'automaticMembership.domainWillAdd' : 'automaticMembership.teamNotIncluded'),
    run: !manageRules || pending ? undefined : () => run(setTeamRule, { id, enabled: !attached }) })
  if (manageDomains) items.push({ id: id + '-revoke', kind: 'button', danger: true, disabled: pending,
    label: t('automaticMembership.removeDomain'), run: () => setPendingRevoke(domain) })
  return items
}

function dnsItems({ t, pending, run, verifyDomain, rotateChallenge }: Rules,
  domain: AutomaticMembershipDomainRecord): AdminItem[] {
  const { id, recordName, recordValue, lastCheckOutcome, lastCheckDetail } = domain
  const items: AdminItem[] = [{ id: id + '-dns', kind: 'notice', label: t('automaticMembership.dnsInstructions') }]
  for (const [field, value] of [['name', recordName], ['value', recordValue]] as const) {
    if (!value) continue
    const label = t('automaticMembership.' + field)
    items.push({ id: id + '-' + field, kind: 'code', label, value, copied: t('automaticMembership.copied'),
      copy: t('automaticMembership.copy', { label: label.toLowerCase() }) })
  }
  if (domain.status === 'pending' && domain.firstSeenAt) items.push({ id: id + '-found', kind: 'notice',
    label: t('automaticMembership.foundOnce') })
  if (lastCheckOutcome && lastCheckOutcome !== 'match' && lastCheckDetail) {
    items.push({ id: id + '-check', kind: 'notice', label: lastCheckDetail, tone: 'warning' })
  }
  items.push({ id: id + '-verify', kind: 'button', label: t('automaticMembership.checkDns'), disabled: pending,
    run: () => run(verifyDomain, { id }) },
  { id: id + '-issue', kind: 'button', label: t('automaticMembership.issueRecord'), disabled: pending,
    run: () => run(rotateChallenge, { id }) })
  return items
}

function confirmation(rules: Rules): AdminSheet | undefined {
  const { t, query, pending, pendingPause, pendingActivate, pendingRevoke, setPendingActivate, setPendingRevoke,
    setPendingPause, run, setStatus, revokeDomain, setEnabled } = rules
  if (!query.data?.permissions.manageDomains) return
  const target = query.data.domains.find(domain => domain.id === (pendingActivate ?? pendingRevoke)?.id)
  if (!pendingPause && !target) return
  const close = () => { setPendingActivate(null); setPendingRevoke(null); setPendingPause(false) }
  const confirm = () => {
    if (pendingPause) run(setEnabled, { enabled: false })
    else if (pendingActivate && target) run(setStatus, { id: target.id, status: 'active' })
    else if (pendingRevoke && target) run(revokeDomain, { id: target.id })
    close()
  }
  const body = !target ? t('automaticMembership.pauseBody')
    : pendingActivate ? t('automaticMembership.activateBody', { domain: target.domain,
      teams: target.rules.map(rule => rule.teamName).join(', ') || t('automaticMembership.selectedTeams') })
      : t('automaticMembership.removeBody', { domain: target.domain })
  const title = t(pendingPause ? 'automaticMembership.pauseTitle'
    : pendingActivate ? 'automaticMembership.startAddingTitle' : 'automaticMembership.removeDomainTitle')
  return { title, close, items: [{ id: 'warning', kind: 'notice', tone: 'warning', label: body },
    { id: 'confirm', kind: 'button', disabled: pending, danger: !pendingActivate, run: confirm,
      label: t(pendingPause ? 'automaticMembership.pauseAdding'
        : pendingActivate ? 'automaticMembership.turnOnAndAdd' : 'automaticMembership.removeDomain') },
    { id: 'cancel', kind: 'button', label: t('common.cancel'), run: close }] }
}
