import { z } from 'zod'
import { draftKey, useDraft, type UseDraftResult } from '../../../navigation/useDraft'

const DraftSchema = z.object({ content: z.string(), clientMessageId: z.string().uuid(),
  submitted: z.object({ agentEndpointId: z.string().uuid() }).optional(),
  selection: z.array(z.object({ id: z.string().uuid(), label: z.string(), endpointId: z.string().uuid() })).max(200) })
export type CommsSenderDraft = z.infer<typeof DraftSchema>
export type CommsSenderDraftController = UseDraftResult<CommsSenderDraft>

/** Words, ordered email selection and retry identity are one persisted draft. */
export const useCommsSenderDraft = (identityId: string, endpointId?: string) => useDraft(
  draftKey('comms-sender-request', `${identityId}:${endpointId ?? 'all'}`), {
    initial: { content: '', clientMessageId: crypto.randomUUID(), selection: [] } as CommsSenderDraft,
    local: { debounceMs: 300 }, isEmpty: (value) => !value.content.trim() && !value.selection.length,
    revive: (value) => { const parsed = DraftSchema.safeParse(value); return parsed.success ? parsed.data : null },
  },
)
