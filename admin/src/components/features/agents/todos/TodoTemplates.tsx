import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UseQueryResult } from '@tanstack/react-query'
import { hasPersonalAgentTodoScope, type AgentTodoTemplateRecord, type AgentTodoTemplateStepInput } from '@nessie/schemas'

import {
  useArchiveAgentTodoTemplate,
  useCreateAgentTodoTemplate,
  useUpdateAgentTodoTemplate,
} from '../../../../facades/agent-todos/hooks'
import { useApprovalRequests, type ApprovalRequest } from '../../../../facades/approvals/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { useToasts } from '../../../../providers/ToastProvider'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { QueryState } from '../../../shared/QueryState'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { holdsTriggers } from '../../triggers/trigger-holders'
import { TodoTemplateEditor } from './TodoTemplateEditor'
import { TodoTemplateCard } from './TodoTemplateCard'
import { useChannels } from '../../../../facades/channels/hooks'
import { useAgentTriggers } from '../../../../facades/triggers/hooks'

type TodoTemplatesProps = {
  agent: AgentRecord
  query: UseQueryResult<AgentTodoTemplateRecord[]>
}

export const TodoTemplates = ({ agent, query }: TodoTemplatesProps) => {
  const { t } = useTranslation('agents')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const canManageTemplates = isOrganizationAdmin || hasPersonalAgentTodoScope(agent)
  const canSchedule = isOrganizationAdmin && holdsTriggers(agent)
  const templates = query.data ?? []
  const { pushToast } = useToasts()
  const createTemplate = useCreateAgentTodoTemplate()
  const updateTemplate = useUpdateAgentTodoTemplate()
  const archiveTemplate = useArchiveAgentTodoTemplate()
  const approvals = useApprovalRequests()
  const { data: channels = [] } = useChannels()
  const { data: triggers = [] } = useAgentTriggers(agent.id, canSchedule)
  const [editingTemplate, setEditingTemplate] = useState<AgentTodoTemplateRecord | null | undefined>()

  const refuseOwnerAction = () => {
    pushToast({
      body: t('todos.ownerOnly'),
      title: t('todos.ownerAccessTitle'),
    })
  }

  // Errors are the editor's to show — it stays open and renders them on the
  // field the server named, per `toFormErrors` — so this deliberately does
  // not catch: a rejection here reaches `TodoTemplateEditor`'s own submit
  // handler.
  const saveTemplate = async (input: {
    description: string | null
    name: string
    steps: AgentTodoTemplateStepInput[]
  }) => {
    if (editingTemplate) {
      await updateTemplate.mutateAsync({
        ...input,
        agentId: agent.id,
        templateId: editingTemplate.id,
        version: editingTemplate.version,
      })
    } else {
      await createTemplate.mutateAsync({
        ...input,
        agentId: agent.id,
        // Person-authored templates are usable immediately. Drafts arrive
        // through the later agent-proposal flow, not a second authoring path.
        status: 'active',
      })
    }
    setEditingTemplate(undefined)
  }

  const archive = (template: AgentTodoTemplateRecord) => {
    archiveTemplate.mutate(
      { agentId: agent.id, templateId: template.id },
      {
        onError: (error) => pushToast({
          body: error.message,
          title: t('todos.archiveFailed'),
        }),
      },
    )
  }

  const editorIsOpen = editingTemplate !== undefined
  const proposalFor = (templateId: string): ApprovalRequest | undefined =>
    approvals.data?.find((approval) => {
      const context = approval.context
      return approval.action === 'agent.todo_template.publish'
        && context?.templateId === templateId
    })

  return (
    <section className="grid gap-4" data-testid="agent-todo-templates">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <SectionLabel>{t('todos.templates.title')}</SectionLabel>
          <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
            {t(hasPersonalAgentTodoScope(agent) ? 'todos.templates.privateDescription' : 'todos.templates.description')}
          </p>
        </div>
        <button
          className="admin-button admin-button-primary"
          onClick={() => {
            if (canManageTemplates) setEditingTemplate(null)
            else refuseOwnerAction()
          }}
          type="button"
        >
          {t('todos.templates.new')}
        </button>
      </div>

      {editorIsOpen ? (
        <TodoTemplateEditor
          onCancel={() => setEditingTemplate(undefined)}
          onSave={saveTemplate}
          saving={createTemplate.isPending || updateTemplate.isPending}
          template={editingTemplate ?? undefined}
        />
      ) : null}

      <QueryState
        className="py-4"
        emptyLabel={
          canManageTemplates
            ? t('todos.templates.emptyOwner')
            : t('todos.templates.emptyMember')
        }
        errorLabel={t('todos.templates.loadFailed')}
        isEmpty={templates.length === 0}
        loadingLabel={t('todos.templates.loading')}
        query={query}
      >
        {() => (
          <div className="grid gap-3">
            {templates.map((template) => (
              <TodoTemplateCard
                canManageTemplates={canManageTemplates}
                canSchedule={canSchedule}
                agent={agent}
                channels={channels}
                key={template.id}
                onArchive={archive}
                onEdit={setEditingTemplate}
                onRefuseOwnerAction={refuseOwnerAction}
                proposal={proposalFor(template.id)}
                template={template}
                trigger={triggers.find((trigger) => trigger.config.todoTemplateId === template.id)}
              />
            ))}
          </div>
        )}
      </QueryState>
    </section>
  )
}
