import type { AgentTemplateSummary } from '@nessie/schemas/agent-packages'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { NewTemplateDialog, UploadPackageDialog } from '../../components/features/agent-templates/TemplateDialogs'
import { TemplateReadState } from '../../components/features/agent-templates/TemplateReadState'
import { TemplatesHelp } from '../../components/features/agent-templates/TemplatesHelp'
import { agentTemplatePath, agentTemplateState } from '../../components/features/agent-templates/agent-template-view'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { Pill } from '../../components/primitives/Pill'
import { DataTable, type DataTableColumn } from '../../components/shared/DataTable'
import { EmptyState } from '../../components/shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useAgentTemplates } from '../../facades/agent-templates/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'

const initialsOf = (name: string): string =>
  name.split(/\s+/u).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('')

/**
 * `/admin/advanced/agent-templates` — every agent Nessie offers a team, as a
 * platform superuser manages them (docs/standards/agent-templates.md). A
 * built-in is always listed, so the page never starts empty: the first thing
 * a person does here is open one, upload a package or start a new template.
 */
export const AgentTemplatesPage = () => {
  const { t } = useTranslation('agentStore')
  // The shelf's own sentence for an agent that brings sub-agents, so both places say it the same way.
  const { t: shelfT } = useTranslation('recruits')
  const isSuperAdmin = useIsSuperAdmin()
  const templates = useAgentTemplates(isSuperAdmin)
  const navigate = useOpenRoute()
  const help = useHelpRail('agent-templates')
  const [dialog, setDialog] = useState<'new' | 'upload' | null>(null)

  const columns: DataTableColumn<AgentTemplateSummary>[] = [
    {
      header: t('templates.columns.agent'),
      key: 'agent',
      render: (row) => (
        <span className="flex min-w-0 max-w-[min(22rem,calc(100vw-7rem))] items-center gap-3">
          <IdentityTile fallback={{ kind: 'initials', text: initialsOf(row.name) }} imageUrl={null}
            label={row.name} size={32} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-[color:var(--tx)]">{row.name}</span>
            <span className="truncate text-xs text-[color:var(--tx3)]">
              {row.agentCount > 1 ? `${shelfT('shelf.comesWith', { count: row.agentCount - 1 })} ` : ''}
              {row.summary}
            </span>
            {/* A phone shows this column alone, so what teams get is said here too. */}
            <span className="truncate text-xs text-[color:var(--tx2)] sm:hidden">
              {t(`templates.state.${agentTemplateState(row)}`)}
            </span>
          </span>
        </span>
      ),
    },
    {
      header: t('templates.columns.offered'),
      key: 'offered',
      render: (row) => [
        t(`templates.placementShort.${row.placement}`),
        ...(row.interface === 'family' ? [t('templates.familyTeams')] : []),
      ].join(' · '),
      secondary: true,
    },
    {
      header: t('templates.columns.teamsGet'),
      key: 'state',
      secondary: true,
      render: (row) => {
        const state = agentTemplateState(row)
        // Only a template with changes waiting, or one nobody is offered, is news.
        return state === 'changes' || state === 'not_offered' ? (
          <Pill tone={state === 'changes' ? 'warning' : 'muted'} uppercase={false}>
            {t(`templates.state.${state}`)}
          </Pill>
        ) : <span className="text-[color:var(--tx2)]">{t(`templates.state.${state}`)}</span>
      },
    },
  ]

  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TemplatesHelp onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader
        actions={isSuperAdmin ? [
          { id: 'template-upload', label: t('templates.upload'), onSelect: () => setDialog('upload'),
            primary: true, priority: 1 },
          { id: 'template-new', label: t('templates.new'), onSelect: () => setDialog('new'), priority: 2 },
        ] : undefined}
        title={t('templates.title')}
      />
      <PageBody>
        {!isSuperAdmin ? (
          <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid="templates-not-superuser">
            {t('templates.notSuperUser')}
          </p>
        ) : templates.isError ? (
          <TemplateReadState list query={templates} />
        ) : (
          <div className="grid gap-4" data-testid="agent-templates-page">
            <p className="text-sm text-[color:var(--tx2)]">{t('templates.description')}</p>
            <DataTable
              columns={columns}
              empty={<EmptyState>{t('templates.empty')}</EmptyState>}
              expandable={false}
              label={t('templates.title')}
              loading={templates.isPending}
              onRowClick={(row) => void navigate(agentTemplatePath(row.key))}
              rowActionLabel={(row) => `${t('templates.open')}: ${row.name}`}
              rowKey={(row) => row.key}
              rows={templates.data?.templates ?? []}
            />
          </div>
        )}
      </PageBody>
      {dialog === 'upload' ? <UploadPackageDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'new' ? (
        <NewTemplateDialog onClose={() => setDialog(null)}
          takenKeys={(templates.data?.templates ?? []).map((template) => template.key)} />
      ) : null}
    </HelpRailLayout>
  )
}
