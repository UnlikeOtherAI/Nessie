import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ScrollView, useWindowDimensions } from 'react-native'
import { NessieButton, NessieNotice, type NessieMenuItem } from '@nessie/mobile-ui'

import { sourceLabel } from './agent-conversations'
import { newMessageKey } from './ConversationDraft'
import { ConversationMove, mayMoveConversationUpdates, type ConversationPlace, type Kept } from './conversation-move'
import { roomThreadPath, type ChatRecord } from './conversation-model'
import { getChatSession } from './session'
import { chatText } from './strings'
import type { WorkspaceProps } from './workspace-data'

export function useMoveUpdates({ api, palette, action }: WorkspaceProps, place: ConversationPlace,
  channel: ChatRecord, item: ChatRecord | null | undefined, active: boolean) {
  const { channelId, threadId, agentId } = place
  const { height } = useWindowDimensions()
  const move = useMemo(() => new ConversationMove({ channelId, threadId, agentId }, newMessageKey,
    (path, body) => api.request(path, 'POST', body), api.moveAttempts), [api, channelId, threadId, agentId])
  const state = useSyncExternalStore(move.subscribe, move.snapshot)
  const [kept, setKept] = useState<Kept>()
  useEffect(() => {
    if (!active || !item || !threadId || getChatSession(api.owner) !== api) return
    const arrival = api.moveArrival.take(api.owner, { channelId, threadId, agentId })
    if (arrival) setKept(arrival)
    const to = move.takeSuccess(active)
    if (to) action('navigate', api.moveArrival.open(to))
  }, [active, api, move, state, channelId, threadId, agentId, action, item])

  const t = (key: string) => chatText(palette, key)
  const press = () => {
    if (active && getChatSession(api.owner) === api) void move.press()
  }
  const pending = state.kind === 'pending' || state.kind === 'moved'
  const offered = mayMoveConversationUpdates(channel, item, agentId) && Boolean(threadId)
  const menu: NessieMenuItem[] = offered ? [{
    id: 'move-updates', title: t('Move updates to a new conversation'), disabled: pending,
    icon: 'arrowUpRight', onPress: press,
  }] : []

  const notice = !item ? null : <>
    {pending && <NessieNotice message={t('Moving updates…')} />}
    {(state.kind === 'failed' || state.kind === 'refused') &&
      <NessieNotice tone="danger" message={t(state.message)} onDismiss={move.dismiss}>
        {state.kind === 'failed' && <NessieButton title={t('Try again')} size="compact" onPress={press} />}
      </NessieNotice>}
    {kept && <ScrollView style={{ maxHeight: height * 0.4, flexGrow: 0 }} nestedScrollEnabled>
      <NessieNotice title={t('Some updates did not move.')} tone="warning" onDismiss={() => setKept(undefined)}
        message={kept.items.map(entry => {
          const name = entry.name || sourceLabel(palette, entry.kind, entry.kind)
          const reason = entry.reason === 'already_there' ? t('Already posts here.')
            : t('Stays in the old conversation. It posts only when that conversation has something new.')
          return name + ' · ' + reason
        }).join('\n')}>
        <NessieButton title={t('Open the old conversation')} size="compact" onPress={() => {
          setKept(undefined)
          action('navigate', roomThreadPath(channelId, kept.from))
        }} />
      </NessieNotice>
    </ScrollView>}
  </>
  return { menu, notice }
}
