import { withQueryParams } from '../../lib/url'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export type TextQuoteAnchor = {
  quote: string
  prefix: string
  suffix: string
  startOffset: number
}

export type AnnotationKind = 'comment' | 'note'
export type AnnotationState = 'open' | 'resolved'

export type KnowledgeAnnotationReaction = {
  id: string
  emoji: string
  userId: string | null
  agentId: string | null
  createdAt: string
}

export type KnowledgeAnnotationRecord = {
  id: string
  pageId: string
  spaceId: string
  kind: AnnotationKind
  state: AnnotationState
  parentId: string | null
  body: string
  authorType: 'user' | 'agent'
  authorId: string
  delegatedByAgentId: string | null
  anchor: TextQuoteAnchor | null
  anchorVersionId: string | null
  orphaned: boolean
  resolvedAt: string | null
  editedAt: string | null
  createdAt: string
  updatedAt: string
  reactions: KnowledgeAnnotationReaction[]
  replies: KnowledgeAnnotationRecord[]
}

export const useKnowledgeAnnotations = (pageId?: string, kind?: AnnotationKind) =>
  useApiQuery<KnowledgeAnnotationRecord[]>({
    enabled: Boolean(pageId),
    keepPrevious: true,
    path: withQueryParams(`/api/knowledge-base/pages/${pageId}/annotations`, { kind }),
    queryKey: knowledgeKeys.annotationsByKind(pageId, kind),
  })

const annotationsInvalidation = (pageId: string) => [knowledgeKeys.annotations(pageId)] as const

export const useCreateComment = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { body: string }) =>
      api.post<KnowledgeAnnotationRecord>(`/api/knowledge-base/pages/${pageId}/comments`, input),
  })

export const useCreateNote = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { body: string; anchor: TextQuoteAnchor; anchorVersionId: string | null }) =>
      api.post<KnowledgeAnnotationRecord>(`/api/knowledge-base/pages/${pageId}/notes`, input),
  })

export const useReplyAnnotation = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { annotationId: string; body: string }) =>
      api.post<KnowledgeAnnotationRecord>(`/api/knowledge-base/annotations/${input.annotationId}/replies`, {
        body: input.body,
      }),
  })

export const useSetAnnotationState = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { annotationId: string; state: AnnotationState }) =>
      api.post<KnowledgeAnnotationRecord>(
        `/api/knowledge-base/annotations/${input.annotationId}/${input.state === 'resolved' ? 'resolve' : 'reopen'}`,
        {},
      ),
  })

export const useEditAnnotation = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { annotationId: string; body: string }) =>
      api.patch<KnowledgeAnnotationRecord>(`/api/knowledge-base/annotations/${input.annotationId}`, {
        body: input.body,
      }),
  })

export const useDeleteAnnotation = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { annotationId: string }) =>
      api.delete<{ id: string; deleted: boolean }>(`/api/knowledge-base/annotations/${input.annotationId}`),
  })

export const useToggleAnnotationReaction = (pageId: string) =>
  useApiMutation({
    invalidate: annotationsInvalidation(pageId),
    mutationFn: (api, input: { annotationId: string; emoji: string }) =>
      api.post<KnowledgeAnnotationRecord>(`/api/knowledge-base/annotations/${input.annotationId}/reactions`, {
        emoji: input.emoji,
      }),
  })
