import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { CommsTicketDraft } from '@nessie/schemas'

import { useCreateConversationTicket, useDraftConversationTicket } from '../../../../facades/comms/tickets'
import { useProjects } from '../../../../facades/projects/hooks'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useToasts } from '../../../../providers/ToastProvider'
import { Checkbox } from '../../../primitives/Checkbox'
import { TaskDialog } from '../../projects/kanban/TaskDialog'
import type { TaskDialogSource } from '../../projects/kanban/useTaskDialogCreate'
import {
  ConversationTicketHeader, type DraftFailure, type DraftRequest, type DraftState,
} from './ConversationTicketHeader'

type ConversationTicketDialogProps = {
  conversationId: string
  /** The person started from this message: the report is around it. */
  anchorMessageId?: string
  clientName: string
  open: boolean
  onClose: () => void
}

const draftFailure = (cause: unknown): DraftFailure => {
  if (cause instanceof ApiClientError && cause.code === 'TICKET_DRAFT_MODEL_UNAVAILABLE') return 'model'
  if (cause instanceof ApiClientError && cause.status === 402) return 'credits'
  return 'failed'
}

/**
 * Create a ticket from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): the ordinary ticket
 * dialog, opened where the person last put a ticket, with its fields drafted
 * by one model call from the conversation. The person edits everything and
 * creates; the ticket and the conversation then link to each other.
 */
export const ConversationTicketDialog = ({
  conversationId, anchorMessageId, clientName, open, onClose,
}: ConversationTicketDialogProps) => {
  const { t } = useTranslation('comms')
  const { t: tp } = useTranslation('projects')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const { data: projects = [] } = useProjects(open)
  const draftCall = useDraftConversationTicket(conversationId)
  const create = useCreateConversationTicket(conversationId)
  // One id per opened dialog: a retried create finishes the same ticket.
  const [requestId] = useState(() => crypto.randomUUID())
  const [state, setState] = useState<DraftState>({ status: 'idle' })
  const [result, setResult] = useState<CommsTicketDraft | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // A draft answered after "Write it myself" or a newer request is dropped.
  const generation = useRef(0)

  const requestDraft: DraftRequest = async (destination, patchDraft, instruction) => {
    const mine = ++generation.current
    setState({ status: 'drafting', boardKey: destination.boardKey })
    try {
      const answer = await draftCall.mutateAsync({
        projectId: destination.projectId,
        ...(destination.boardId ? { boardId: destination.boardId } : {}),
        ...(anchorMessageId ? { anchorMessageId } : {}),
        ...(instruction ? { instruction } : {}),
      })
      if (mine !== generation.current) return
      patchDraft({
        title: answer.draft.title,
        purpose: answer.draft.purpose,
        detail: answer.draft.detail,
        typeId: answer.draft.typeId,
        priority: answer.draft.priority,
      })
      setResult(answer)
      setTicked(new Set(answer.files.filter((file) => file.suggested).map((file) => file.attachmentId)))
      setState({ status: 'drafted', boardKey: destination.boardKey, language: answer.draft.language })
    } catch (cause) {
      if (mine !== generation.current) return
      setState({ status: 'failed', boardKey: destination.boardKey, failure: draftFailure(cause) })
    }
  }
  // The automatic draft is one paid call per opened dialog, however often its effect runs.
  const autoStarted = useRef(false)
  const autoDraft: DraftRequest = async (destination, patchDraft) => {
    if (autoStarted.current) return
    autoStarted.current = true
    await requestDraft(destination, patchDraft)
  }
  const writeMyself = () => {
    generation.current += 1
    setState({ status: 'manual' })
  }

  const source = useMemo<TaskDialogSource>(() => ({
    draftScope: `from-conversation:${conversationId}${anchorMessageId ? `:${anchorMessageId}` : ''}`,
    header: (view) => (
      <ConversationTicketHeader
        clientName={clientName}
        onAutoRequest={autoDraft}
        onRequest={requestDraft}
        onWriteMyself={writeMyself}
        state={state}
        view={view}
      />
    ),
    footer: (view) => {
      const files = result?.files ?? []
      const projectName = projects.find((project) => project.id === view.projectId)?.name ?? null
      return (
        <div className="grid gap-2 text-sm">
          {files.length > 0 ? (
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-xs font-semibold uppercase text-[color:var(--tx3)]">{t('tickets.files')}</legend>
              {files.map((file) => (
                <Checkbox checked={ticked.has(file.attachmentId)} key={file.attachmentId} label={file.name}
                  onChange={(checked) => setTicked((current) => {
                    const next = new Set(current)
                    if (checked) next.add(file.attachmentId)
                    else next.delete(file.attachmentId)
                    return next
                  })} />
              ))}
            </fieldset>
          ) : null}
          {projectName ? (
            <p className="text-xs text-[color:var(--tx3)]">
              {files.length > 0 ? t('tickets.audienceWithFiles', { project: projectName })
                : t('tickets.audience', { project: projectName })}
            </p>
          ) : null}
        </div>
      )
    },
    submit: async (input) => {
      if (!input.projectId) throw new Error(t('tickets.projectRequired'))
      return create.mutateAsync({
        requestId,
        projectId: input.projectId,
        ...(input.boardId ? { boardId: input.boardId } : {}),
        title: input.title,
        ...(input.purpose ? { purpose: input.purpose } : {}),
        ...(input.detail ? { detail: input.detail } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.typeId ? { typeId: input.typeId } : {}),
        ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
        ...(input.assigneeUserId ? { assigneeUserId: input.assigneeUserId } : {}),
        ...(input.labelIds?.length ? { labelIds: input.labelIds } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate === null ? null : new Date(input.dueDate) } : {}),
        ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
        ...(ticked.size > 0 ? { conversationAttachmentIds: [...ticked] } : {}),
        ...(result?.span ? { span: result.span } : {}),
      })
    },
  // `requestDraft`, `autoDraft` and `writeMyself` read only refs and setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }), [anchorMessageId, clientName, conversationId, create, projects, requestId, result, state, t, ticked])

  const announce = (task: TaskRecord) => {
    const project = projects.find((candidate) => candidate.id === task.projectId)
    if (!project) return
    pushToast({
      body: task.title ?? '',
      onOpen: () => { void navigate(`/projects/${project.id}/board?task=${encodeURIComponent(task.id)}`) },
      title: tp('taskDialog.ticketAdded', { project: project.name }),
    })
  }

  return <TaskDialog onClose={onClose} onCreated={announce} open={open} source={source} />
}
