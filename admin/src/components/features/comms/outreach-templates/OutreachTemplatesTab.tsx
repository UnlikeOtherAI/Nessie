import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageTemplate } from '@nessie/schemas'

import { useOutreachTemplates } from '../../../../facades/comms-outreach-templates/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { languageName } from '../LanguagePicker'
import { NewTemplateDialog } from './NewTemplateDialog'
import { outreachTemplatePath, variantCells } from './template-model'
import { useTemplateWriter } from './useTemplateWriter'

/** Which channels a template has wording for, and how its WhatsApp wording stands. */
const Wording = ({ template }: { template: MessageTemplate }) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const cells = variantCells(template)
  if (cells.length === 0) return <span className="text-[color:var(--tx3)]">{t('list.noWording')}</span>
  const channels = [...new Set(cells.map((cell) => cell.channel))]
  const languages = [...new Set(cells.map((cell) => cell.language))]
  const waiting = cells.filter((cell) => cell.current.approvalState === 'submitted').length
  return (
    <div className="grid gap-0.5">
      <div>{channels.map((channel) => t(`channels.${channel}`)).join(' · ')}</div>
      <div className="text-xs text-[color:var(--tx3)]">
        {languages.map((language) => languageName(language, i18n.language)).join(', ')}
      </div>
      {waiting > 0 ? (
        <div className="text-xs text-[color:var(--info-text)]">{t('list.waiting', { count: waiting })}</div>
      ) : null}
    </div>
  )
}

/**
 * Outreach › Templates: the team's reusable messages, or — for a team with
 * none yet — what a template is and the one button that makes the first. A
 * row opens the template's page. The Outreach home mounts this under its
 * `?tab=templates`; New template is here rather than in the page's header,
 * so the home needs nothing of its own for it.
 */
export const OutreachTemplatesTab = () => {
  const { t } = useTranslation('outreachTemplates')
  const navigate = useOpenRoute()
  const canWrite = useTemplateWriter()
  const templates = useOutreachTemplates()
  const [creating, setCreating] = useState(false)
  const onOpen = (id: string) => void navigate(outreachTemplatePath(id))
  const onCreate = () => setCreating(true)
  const rows = (templates.data ?? []).filter((template) => !template.archivedAt)
    .sort((left, right) => left.name.localeCompare(right.name))
  const table = (loading: boolean) => (
    <DataTable
      columns={[
        { header: t('list.name'), key: 'name', render: (template: MessageTemplate) => (
          <div className="min-w-0">
            <div className="truncate font-medium">{template.name}</div>
            <div className="text-xs text-[color:var(--tx3)]">{t(`purpose.${template.purpose}`)}</div>
            <div className="mt-1 text-xs text-[color:var(--tx2)] @3xl:hidden"><Wording template={template} /></div>
          </div>
        ) },
        { header: t('list.wording'), hideWhenNarrow: true, key: 'wording',
          render: (template: MessageTemplate) => <Wording template={template} /> },
      ]}
      expandable={false}
      label={t('list.label')}
      loading={loading}
      onRowClick={(template) => onOpen(template.id)}
      rowActionLabel={(template) => t('list.open', { name: template.name })}
      rowKey={(template) => template.id}
      rows={rows}
    />
  )
  const newButton = (primary: boolean) => canWrite ? (
    <button className={`admin-button admin-button-compact ${primary ? 'admin-button-primary' : 'admin-button-secondary'}`}
      onClick={onCreate} type="button">{t('list.new')}</button>
  ) : null
  // Rows arriving, in the table's own frame: the tab does not yet know whether there is anything to list.
  const loading = templates.data === undefined && !templates.isError
  return (
    <div className="grid gap-3">
      {loading ? table(true) : (
        <QueryState errorLabel={t('list.loadFailed')} loadingLabel={t('list.loading')} query={templates}>
          {() => rows.length === 0 ? (
            <EmptyState action={newButton(true)} title={t('list.firstTime.title')}>{t('list.firstTime.body')}</EmptyState>
          ) : (
            <>
              <div className="flex justify-end">{newButton(false)}</div>
              {table(false)}
            </>
          )}
        </QueryState>
      )}
      {creating ? (
        <NewTemplateDialog onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); onOpen(id) }} />
      ) : null}
    </div>
  )
}
