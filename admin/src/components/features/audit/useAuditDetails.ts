import { useTranslation } from 'react-i18next'
import type { AuditEntry } from '../../../facades/audit/hooks'
import { useProjects, useTeams } from '../../../facades/projects/hooks'
import { useActorNames } from '../../shared/ActorName'
import { auditActionLabel, auditOutcome } from './audit-words'

export function useAuditDetails(entry: AuditEntry, enabled: boolean) {
  const { t, i18n } = useTranslation('operations')
  const locale = i18n.resolvedLanguage ?? 'en-GB'
  const resolveActor = useActorNames()
  const teams = useTeams()
  const projects = useProjects(enabled)
  const actor = resolveActor(entry.actorType, entry.actorId)
  const outcome = auditOutcome(entry.outcome)
  const teamName = teams.data?.find((team) => team.id === entry.teamId)?.name
  const projectName = projects.data?.find((project) => project.id === entry.projectId)?.name

  const facts = [
    { label: t('audit.when'), value: new Date(entry.createdAt).toLocaleString(locale) },
    { label: t('audit.who'), value: actor },
    { label: t('audit.what'), value: auditActionLabel(entry.action) },
    { label: t('audit.outcomeLabel'), value: outcome.label },
    ...(entry.reason ? [{ label: t('audit.why'), value: entry.reason }] : []),
    { label: t('audit.record'), mono: true, value: [entry.resourceType, entry.resourceId].filter(Boolean).join(' ') },
    ...(entry.teamId ? [{ label: t('audit.team'), value: teamName ?? entry.teamId }] : []),
    ...(entry.projectId ? [{ label: t('audit.project'), value: projectName ?? entry.projectId }] : []),
    ...(entry.channelId ? [{ label: t('audit.conversation'), mono: true, value: entry.channelId }] : []),
  ]
  const technical = [
    { label: t('audit.actionCode'), mono: true, value: entry.action },
    { label: t('audit.actor'), mono: true, value: `${entry.actorType} ${entry.actorId}` },
    { label: t('audit.request'), mono: true, value: entry.requestId },
    ...(entry.ipAddress ? [{ label: t('audit.ipAddress'), mono: true, value: entry.ipAddress }] : []),
    ...(entry.userAgent ? [{ label: t('audit.browserOrApp'), value: entry.userAgent }] : []),
    { label: t('audit.entry'), mono: true, value: entry.id },
  ]
  const metadata = Object.entries(entry.metadata ?? {})

  return { t, actor, facts, technical, metadata }
}
