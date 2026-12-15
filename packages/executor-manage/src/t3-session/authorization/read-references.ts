import * as S from '@nessie/t3-session-source/contracts'
import * as Schema from 'effect/Schema'
import { T3EnvironmentError } from './errors.js'

/** References in original read records. Paths/native IDs remain transcript metadata,
 * not filesystem/native capabilities. Never inspect opaque tool output as authority.
 */
export class T3ReadReferences {
  readonly threads = new Set<string>()
  readonly environments = new Set<string>()
  readonly projects = new Map<string, string>()

  thread(id: string | null | undefined): void { if (id) this.threads.add(id) }
  environment(id: string | null | undefined): void { if (id) this.environments.add(id) }
  remote(value: S.OrchestrationV2RemoteTaskChild | S.OrchestrationV2DelegatedFrom | undefined): void {
    if (value) { this.environment(value.environmentId); this.thread(value.threadId) }
  }
  context(value: S.OrchestrationMessageContext | undefined): void {
    for (const record of value?.records ?? []) {
      if (!Schema.is(S.KnownComposerContextRecord)(record)) {
        throw new T3EnvironmentError('T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND')
      }
      switch (record.kind) {
        case 'thread': this.environment(record.environmentId); this.thread(record.threadId); break
        case 'environment': this.environment(record.environmentId); break
        // Stored context belongs to the admitted message; byte/resource access is separately authorized.
        case 'image': case 'file': case 'terminal': case 'mention': case 'review-comment':
        case 'element': case 'preview-annotation': case 'skill': break
        default: { const exhaustive: never = record; return exhaustive }
      }
    }
  }
  notification(value: S.OrchestrationV2Notification | undefined): void {
    if (value && 'childThreadId' in value.source) this.thread(value.source.childThreadId)
  }
  pending(values: S.OrchestrationV2ThreadShell['pendingBackgroundTasks']
    | S.OrchestrationV2ProviderThread['pendingBackgroundTasks']): void {
    for (const value of values ?? []) if ('childThreadId' in value) this.thread(value.childThreadId)
  }
  shell(value: S.OrchestrationV2ThreadShell | S.OrchestrationV2AppThread): void {
    this.thread(value.id)
    if (this.projects.has(value.id) && this.projects.get(value.id) !== value.projectId) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
    }
    this.projects.set(value.id, value.projectId)
    this.thread(value.lineage.rootThreadId)
    this.thread(value.lineage.parentThreadId)
    if (value.forkedFrom?.type === 'run') this.thread(value.forkedFrom.threadId)
    this.remote(value.delegatedFrom)
    if ('pendingBackgroundTasks' in value) this.pending(value.pendingBackgroundTasks)
  }
  run(value: S.OrchestrationV2Run): void {
    this.thread(value.threadId)
    this.thread(value.sourcePlanRef?.threadId)
  }
  message(value: S.OrchestrationV2ConversationMessage): void {
    this.thread(value.threadId)
    this.thread(value.senderThreadId)
    this.context(value.context)
    this.notification(value.notification)
  }
  subagent(value: S.OrchestrationV2Subagent): void {
    this.thread(value.threadId)
    this.thread(value.childThreadId)
    this.remote(value.remoteChild)
    for (const agent of value.workflow?.agents ?? []) this.thread(agent.childThreadId)
  }
  providerThread(value: S.OrchestrationV2ProviderThread): void {
    this.thread(value.appThreadId)
    this.pending(value.pendingBackgroundTasks)
  }
  handoff(value: S.OrchestrationV2ContextHandoff): void {
    this.thread(value.threadId)
    for (const message of value.history?.messages ?? []) this.thread(message.threadId)
  }
  transfer(value: S.OrchestrationV2ContextTransfer): void {
    this.thread(value.sourceThreadId)
    this.thread(value.targetThreadId)
    this.thread(value.sourcePoint.threadId)
    this.thread(value.basePoint?.threadId)
  }
  item(value: S.OrchestrationV2TurnItem): void {
    this.thread(value.threadId)
    switch (value.type) {
      case 'user_message': this.thread(value.senderThreadId); this.context(value.context); break
      case 'notification': this.notification(value); break
      case 'fork':
        if (value.source.type === 'run') this.thread(value.source.threadId)
        this.thread(value.targetThreadId)
        break
      case 'thread_created': this.thread(value.targetThreadId); break
      case 'subagent': this.thread(value.childThreadId); this.remote(value.remoteChild); break
      case 'link_request': this.environment(value.environmentId); this.environment(value.linkedEnvironmentId); break
      case 'assistant_message': case 'reasoning': case 'proposed_plan': case 'todo_list':
      case 'user_input_request': case 'file_change': case 'command_execution': case 'file_search':
      case 'web_search': case 'approval_request': case 'checkpoint': case 'run_interrupt_request':
      case 'run_interrupt_result': case 'system_notice': case 'error': case 'compaction':
      case 'handoff': case 'secret_request': case 'dynamic_tool': break
      default: { const exhaustive: never = value; return exhaustive }
    }
  }
  projected(value: S.OrchestrationV2ProjectedTurnItem): void {
    this.thread(value.sourceThreadId)
    this.item(value.item)
  }
  projection(value: S.OrchestrationV2ThreadProjection): void {
    this.shell(value.thread)
    value.runs.forEach(row => this.run(row))
    value.nodes.forEach(row => this.thread(row.threadId))
    value.subagents.forEach(row => this.subagent(row))
    value.providerThreads.forEach(row => this.providerThread(row))
    value.messages.forEach(row => this.message(row))
    value.plans.forEach(row => this.thread(row.threadId))
    value.turnItems.forEach(row => this.item(row))
    value.checkpointScopes.forEach(row => this.thread(row.threadId))
    value.checkpoints.forEach(row => this.thread(row.threadId))
    value.contextHandoffs.forEach(row => this.handoff(row))
    value.contextTransfers.forEach(row => this.transfer(row))
    value.visibleTurnItems.forEach(row => this.projected(row))
  }
  event(value: S.OrchestrationV2DomainEvent): void {
    this.thread(value.threadId)
    switch (value.type) {
      case 'thread.created': case 'thread.archived': case 'thread.unarchived': case 'thread.deleted':
      case 'thread.settled': case 'thread.unsettled': case 'thread.snoozed': case 'thread.unsnoozed':
      case 'thread.pinned': case 'thread.auto-settle-set': case 'thread.unpinned': case 'thread.pin-reordered':
      case 'thread.active-reordered': case 'thread.tags-updated': case 'thread.visited': case 'thread.marked-unread':
      case 'thread.metadata-updated': case 'thread.pull-request-synced': case 'thread.runtime-mode-updated':
      case 'thread.interaction-mode-updated': case 'thread.model-selection-updated': case 'thread.provider-switched':
      case 'thread.guest-share-updated': this.shell(value.payload); break
      case 'run.created': case 'run.updated': this.run(value.payload); break
      case 'node.updated': case 'plan.updated': case 'checkpoint-scope.created': case 'checkpoint.captured':
        this.thread(value.payload.threadId); break
      case 'subagent.updated': this.subagent(value.payload); break
      case 'provider-thread.updated': this.providerThread(value.payload); break
      case 'message.updated': this.message(value.payload); break
      case 'turn-item.updated': this.item(value.payload); break
      case 'context-handoff.updated': this.handoff(value.payload); break
      case 'context-transfer.created': case 'context-transfer.updated': this.transfer(value.payload); break
      // These original records have only identities local to the event's admitted source thread graph.
      case 'thread.pull-request-link-updated': case 'run.background-work-cancelled':
      case 'run-attempt.created': case 'run-attempt.updated': case 'provider-session.attached':
      case 'provider-session.updated': case 'provider-session.detached': case 'provider-turn.updated':
      case 'runtime-request.updated': case 'checkpoint.rollback-requested': break
      default: { const exhaustive: never = value; return exhaustive }
    }
  }
}
