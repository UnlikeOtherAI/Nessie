import type { AgentPackage, AgentPackageAgent } from '@nessie/schemas/agent-packages'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Pill } from '../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { TeamDiagram } from '../../shared/TeamDiagram'
import { modelTierName } from '../model-tiers/tier-copy'
import {
  agentTemplateAgentPath,
  linksTo,
  newTemplateAgentPath,
  packageAgentsInOrder,
  packageTeamDiagram,
} from './agent-template-view'

/**
 * The template's team: who is in it and who hands work to whom. The lead is
 * the agent a person hires or adds; everyone below it comes with it. Each row
 * opens that agent's own page, where everything about it is changed.
 */
export const TemplateTeamTab = ({ pkg }: { pkg: AgentPackage }) => {
  const { t } = useTranslation('agentStore')
  const { t: tiersT } = useTranslation('modelTiers')
  const navigate = useOpenRoute()
  const nameOf = (id: string) => pkg.agents.find((agent) => agent.id === id)?.name ?? id

  const levelOf = (agent: AgentPackageAgent): string => {
    if (!agent.level) return t('templates.agent.levelDefault')
    return agent.level === 'lowest' ? t('templates.agent.levelLowest') : modelTierName(agent.level, tiersT)
  }
  const columns: DataTableColumn<AgentPackageAgent>[] = [
    {
      header: t('templates.columns.agent'),
      key: 'agent',
      render: (agent) => (
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-[color:var(--tx)]">{agent.name}</span>
            {agent.id === pkg.lead ? <Pill tone="muted" uppercase={false}>{t('templates.team.lead')}</Pill> : null}
          </span>
          <span className="truncate text-xs text-[color:var(--tx3)]">{agent.role}</span>
        </span>
      ),
    },
    {
      header: t('templates.team.handedWorkBy'),
      key: 'from',
      render: (agent) => (agent.id === pkg.lead
        ? t(`templates.team.leadFrom.${pkg.placement}`)
        : linksTo(pkg, agent.id).map((link) => nameOf(link.from)).join(', ') || '—'),
      secondary: true,
    },
    { header: t('templates.agent.level'), key: 'level', render: levelOf, secondary: true },
    {
      header: t('templates.agent.tools'),
      key: 'tools',
      render: (agent) => (agent.tools || agent.apps ? t('templates.team.toolsExact')
        : agent.toolCategories
          ? t('templates.team.toolsOnly', { count: agent.toolCategories.length })
          : t('templates.team.toolsOrdinary')),
      secondary: true,
    },
    {
      header: t('templates.team.comesWith'),
      key: 'extras',
      render: (agent) => [
        ...(agent.documents?.length ? [t('templates.team.documents', { count: agent.documents.length })] : []),
        ...(agent.checklists?.length ? [t('templates.team.checklists', { count: agent.checklists.length })] : []),
      ].join(' · ') || '—',
      secondary: true,
    },
  ]

  return (
    <Section
      actions={(
        <button className="admin-button admin-button-secondary admin-button-compact" data-testid="template-add-agent"
          onClick={() => void navigate(newTemplateAgentPath(pkg.key))} type="button">
          {t('templates.team.addAgent')}
        </button>
      )}
      description={t(`templates.team.description.${pkg.placement}`)}
      title={t('templates.tabs.team')}
    >
      <div className="grid gap-4" data-testid="template-team">
        {/* A team of one has nothing to draw. */}
        {pkg.agents.length > 1 ? (
          <TeamDiagram
            graph={packageTeamDiagram(pkg, (id) => agentTemplateAgentPath(pkg.key, id))}
            onNavigate={(href) => void navigate(href)}
          />
        ) : null}
        <p className="text-sm text-[color:var(--tx2)]">{t('templates.team.openHint')}</p>
        <DataTable
          columns={columns}
          expandable={false}
          label={t('templates.tabs.team')}
          onRowClick={(agent) => void navigate(agentTemplateAgentPath(pkg.key, agent.id))}
          rowActionLabel={(agent) => `${t('templates.open')}: ${agent.name}`}
          rowKey={(agent) => agent.id}
          rows={packageAgentsInOrder(pkg)}
        />
      </div>
    </Section>
  )
}
