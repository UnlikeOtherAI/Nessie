import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { record, records, string as text, type ChatRecord } from '../conversation-model'
import { byId } from '../workspace-data'
import type { ChatSession } from '../session'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceInput, WorkspaceRow, WorkspaceSheet, WorkspaceStatus, WorkspaceText,
  workspaceStyles,
} from '../WorkspacePrimitives'
import { mailText } from './mailStrings'
import {
  isSharedConfirmationError, type ConnectedMailAttachment, type ConnectedMailScope, type ConnectedMailSource,
} from './mailTypes'

type TargetAttachment = Pick<ConnectedMailAttachment, 'index' | 'filename'>

export function AndroidSaveToDocsSheet({
  api, palette, source, accountId, threadId, messageId, folder, accountScope, attachments, onClose, onSaved,
}: {
  api: ChatSession; palette: Record<string, string>
  source: ConnectedMailSource; accountId: string; threadId: string; messageId: string
  folder?: string; accountScope: ConnectedMailScope; attachments: readonly TargetAttachment[]
  onClose: () => void; onSaved: (message: string) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [spaces, setSpaces] = useState<ChatRecord[]>([])
  const [pages, setPages] = useState<ChatRecord[]>([])
  const [selectedSpaceId, setSelectedSpaceId] = useState('')
  const [parentPageId, setParentPageId] = useState('')
  const [title, setTitle] = useState(attachments.length === 1 ? attachments[0]!.filename : '')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const [problem, setProblem] = useState<unknown>()

  const loadSpaces = useCallback(async () => {
    setLoading(true)
    setProblem(undefined)
    try {
      const data = await api.get('/api/v1/knowledge/spaces?includePersonal=true')
      const list = records(data)
      setSpaces(list)
      if (list.length > 0 && !selectedSpaceId) {
        setSelectedSpaceId(byId(list[0]!))
      }
    } catch (error) {
      setProblem(error)
    } finally {
      setLoading(false)
    }
  }, [api, selectedSpaceId])

  useEffect(() => {
    void loadSpaces()
  }, [loadSpaces])

  useEffect(() => {
    if (!selectedSpaceId) {
      setPages([])
      return
    }
    let alive = true
    setParentPageId('')
    void api.get(`/api/v1/knowledge/spaces/${encodeURIComponent(selectedSpaceId)}/page-summaries`)
      .then(raw => {
        if (!alive) return
        setPages(records(raw).filter(item => text(item.kind) !== 'file'))
      })
      .catch(() => {
        if (alive) setPages([])
      })
    return () => { alive = false }
  }, [api, selectedSpaceId])

  const selectedSpace = spaces.find(item => byId(item) === selectedSpaceId)
  const isPersonalSpace = Boolean(
    selectedSpace
    && selectedSpace.visibility === 'private'
    && selectedSpace.userId === api.userId
    && (!Array.isArray(selectedSpace.memberUserIds)
      || selectedSpace.memberUserIds.every(id => id === api.userId))
    && (!Array.isArray(selectedSpace.memberAgentIds) || selectedSpace.memberAgentIds.length === 0),
  )

  const submit = async (confirmSharedSpace: boolean) => {
    if (!selectedSpaceId || saving || !attachments.length) return
    if (accountScope === 'personal' && !isPersonalSpace && !confirmSharedSpace) {
      setNeedsConfirm(true)
      return
    }
    setSaving(true)
    setProblem(undefined)
    try {
      for (const item of attachments) {
        const path = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}`
          + `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`
          + `/attachments/${item.index}/save-to-docs`
        await api.request(path, 'POST', {
          ...(folder ? { folder } : {}),
          spaceId: selectedSpaceId,
          ...(parentPageId ? { parentPageId } : {}),
          ...(attachments.length === 1 && title.trim() ? { title: title.trim() } : { title: item.filename }),
          ...(confirmSharedSpace ? { confirmSharedSpace: true } : {}),
        })
      }
      onSaved(t('Saved to Nessie Documents'))
      onClose()
    } catch (error) {
      if (isSharedConfirmationError(error)) {
        setNeedsConfirm(true)
      } else {
        setProblem(error)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <WorkspaceSheet
      palette={palette}
      title={t(attachments.length > 1 ? 'Save All to Nessie Documents' : 'Save to Nessie Documents')}
      onClose={() => { if (!saving) onClose() }}
      leading={<ChatButton palette={palette} title={t('Cancel')} disabled={saving} onPress={onClose} />}
      trailing={<ChatButton palette={palette} title={t(attachments.length > 1 ? 'Save all' : 'Save')}
        emphasis disabled={saving || !selectedSpaceId} onPress={() => { void submit(needsConfirm) }} />}
    >
      <WorkspaceStatus palette={palette} problem={problem} pending={loading}
        retry={problem ? () => { void loadSpaces() } : undefined} />

      {attachments.length === 1 ? (
        <View style={workspaceStyles.stack}>
          <WorkspaceText palette={palette} heading muted>{t('Document title')}</WorkspaceText>
          <WorkspaceInput palette={palette} value={title} onChangeText={setTitle} editable={!saving} />
        </View>
      ) : null}

      {needsConfirm ? (
        <View style={[styles.warnBox, { backgroundColor: theme.controlSurface, borderColor: theme.warning }]}>
          <View style={styles.warnHeader}>
            <MaterialIcons name="lock-outline" size={18} color={theme.warning} />
            <Text style={[styles.warnTitle, { color: theme.ink }]}>{t('Personal mailbox confirmation')}</Text>
          </View>
          <Text style={[styles.warnBody, { color: theme.muted }]}>
            {t('This attachment comes from an Only you personal mailbox. Confirm saving it into a shared Docs space.')}
          </Text>
          <ChatButton palette={palette} title={t('Confirm & Share')} emphasis disabled={saving}
            onPress={() => { void submit(true) }} />
        </View>
      ) : null}

      <View style={workspaceStyles.stack}>
        <WorkspaceText palette={palette} heading muted>{t('Select a Docs space')}</WorkspaceText>
        <WorkspaceGroup palette={palette}>
          {spaces.map(space => {
            const id = byId(space)
            const privateSpace = text(space.visibility) === 'private'
            return (
              <WorkspaceRow key={id} palette={palette}
                title={text(space.name) || text(space.title)}
                preview={privateSpace ? t('Only you') : undefined}
                selected={id === selectedSpaceId}
                onPress={() => { setNeedsConfirm(false); setSelectedSpaceId(id) }} />
            )
          })}
        </WorkspaceGroup>
      </View>

      {pages.length > 0 ? (
        <View style={workspaceStyles.stack}>
          <WorkspaceText palette={palette} heading muted>{t('Parent folder (optional)')}</WorkspaceText>
          <WorkspaceGroup palette={palette}>
            <WorkspaceRow palette={palette} title={t('Root of space')} selected={!parentPageId}
              onPress={() => setParentPageId('')} />
            {pages.slice(0, 20).map(page => {
              const id = byId(page)
              return (
                <WorkspaceRow key={id} palette={palette} title={text(record(page).title)}
                  selected={id === parentPageId} onPress={() => setParentPageId(id)} />
              )
            })}
          </WorkspaceGroup>
        </View>
      ) : null}
    </WorkspaceSheet>
  )
}

const styles = StyleSheet.create({
  warnBox: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8 },
  warnHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  warnTitle: { fontSize: 15, fontWeight: '700' },
  warnBody: { fontSize: 13, lineHeight: 19 },
})
