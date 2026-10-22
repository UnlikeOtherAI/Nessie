import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { isLifecycleField, type CommsOverviewStages, type CommsConversationListResponse,
  type CommsConversationDetail, type CrmObject, type CrmRecordDetail } from '@nessie/schemas'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from './keys'

/** Cached rows retain stage keys; their visible names follow the current metadata. */
export const cacheClientsStageLabels = (
  cache: QueryClient, metadata: CommsOverviewStages, teamId: string,
): void => {
  if (metadata.state === 'unavailable') return
  const byKey = new Map(metadata.state === 'ready' ? metadata.stages.map((stage) => [stage.key, stage]) : [])
  const lifecycle = <T extends { lifecycle: { key: string; label: string } | null }>(row: T): T => ({
    ...row, lifecycle: row.lifecycle ? byKey.get(row.lifecycle.key) ?? null : null,
  })
  cache.setQueriesData<InfiniteData<CommsConversationListResponse>>({ queryKey: customerCommsKeys.conversationLists },
    (value) => value && { ...value, pages: value.pages.map((page) => ({ ...page,
      conversations: page.conversations.map(lifecycle),
    })) })
  cache.setQueriesData<CommsConversationDetail>({ queryKey: customerCommsKeys.all,
    predicate: (query) => query.queryKey[1] === 'conversation' && query.queryKey.length === 3,
  }, (value) => value && { ...value, conversation: lifecycle(value.conversation) })
  const schema = (value: CrmObject): CrmObject => value.kind !== 'contacts' || value.teamId !== teamId
    || (metadata.state === 'ready' && value.provider !== metadata.provider) ? value : { ...value,
    fields: value.fields.map((field) =>
      isLifecycleField(field.key) ? { ...field,
        options: metadata.state === 'ready'
          ? metadata.stages.map(({ key, ...option }) => ({ value: key, ...option })) : [],
      } : field) }
  cache.setQueriesData<CrmObject>({ queryKey: commsCrmKeys.all,
    predicate: (query) => query.queryKey[1] === 'fields',
  }, (value) => value && schema(value))
  cache.setQueriesData<CrmRecordDetail>({ queryKey: commsCrmKeys.all,
    predicate: (query) => query.queryKey[1] === 'record',
  }, (value) => value && { ...value, schema: schema(value.schema) })
}
