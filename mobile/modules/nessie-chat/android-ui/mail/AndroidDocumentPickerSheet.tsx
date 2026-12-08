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
import type { SelectedNessieDocument } from './mailTypes'

export function AndroidDocumentPickerSheet({
  api, palette, onClose, onAttachDocument, onInsertLink,
}: {
  api: ChatSession; palette: Record<string, string>
  onClose: () => void
  onAttachDocument: (doc: SelectedNessieDocument) => void
  onInsertLink: (doc: SelectedNessieDocument) => void
}) {
  const t = useCallback((key: string) => mailText(palette, key), [palette])
  const theme = colors(palette)
  const [spaces, setSpaces] = useState<ChatRecord[]>([])
  const [selectedSpaceId, setSelectedSpaceId] = useState('')
  const [pages, setPages] = useState<ChatRecord[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [chosen, setChosen] = useState<SelectedNessieDocument | null>(null)
  const [problem, setProblem] = useState<unknown>()

  useEffect(() => {
    let alive = true
    setLoading(true)
    void api.get('/api/knowledge-base/spaces?includePersonal=true').then(raw => {
      if (!alive) return
      const list = records(raw)
      setSpaces(list)
      if (list.length > 0) setSelectedSpaceId(byId(list[0]!))
      setLoading(false)
    }).catch(error => {
      if (alive) { setProblem(error); setLoading(false) }
    })
    return () => { alive = false }
  }, [api])

  useEffect(() => {
    let alive = true
    const clean = query.trim()
    if (clean) {
      const timer = setTimeout(() => {
        setLoading(true)
        void api.request('/api/knowledge-base/search', 'POST', { query: clean, limit: 30 }).then(raw => {
          if (!alive) return
          const hits = records(raw).map(hit => record(hit.page))
          setPages(hits.filter(p => byId(p)))
          setLoading(false)
        }).catch(error => {
          if (alive) { setProblem(error); setLoading(false) }
        })
      }, 220)
      return () => { alive = false; clearTimeout(timer) }
    }
    if (!selectedSpaceId) { setPages([]); return () => { alive = false } }
    setLoading(true)
    void api.get(`/api/knowledge-base/spaces/${encodeURIComponent(selectedSpaceId)}/page-summaries`).then(raw => {
      if (!alive) return
      setPages(records(raw))
      setLoading(false)
    }).catch(error => {
      if (alive) { setProblem(error); setLoading(false) }
    })
    return () => { alive = false }
  }, [api, query, selectedSpaceId])

  return (
    <WorkspaceSheet palette={palette} title={t('Attach from Nessie Documents')} onClose={onClose}
      leading={<ChatButton palette={palette} title={t('Cancel')} onPress={onClose} />}>
      <WorkspaceInput palette={palette} value={query} onChangeText={setQuery}
        placeholder={t('Search documents')} returnKeyType="search" />

      {!query.trim() && spaces.length > 0 ? (
        <View style={workspaceStyles.stack}>
          <WorkspaceText palette={palette} heading muted>{t('Select a Docs space')}</WorkspaceText>
          <View style={styles.spaceChips}>
            {spaces.map(space => {
              const id = byId(space)
              const active = id === selectedSpaceId
              return (
                <ChatButton key={id} palette={palette} title={text(space.name) || text(space.title)}
                  compact emphasis={active} onPress={() => setSelectedSpaceId(id)} />
              )
            })}
          </View>
        </View>
      ) : null}

      <WorkspaceStatus palette={palette} problem={problem} pending={loading} />

      {chosen ? (
        <View style={[styles.modeCard, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
          <Text style={[styles.modeTitle, { color: theme.ink }]} numberOfLines={1}>{chosen.title}</Text>
          <View style={styles.modeButtons}>
            <ChatButton palette={palette} title={t('Attach as file')} icon="attach-file" emphasis compact
              onPress={() => { onAttachDocument(chosen); onClose() }} />
            <ChatButton palette={palette} title={t('Insert document link')} icon="link" compact
              onPress={() => { onInsertLink(chosen); onClose() }} />
          </View>
        </View>
      ) : null}

      {!loading && pages.length === 0 ? (
        <WorkspaceStatus palette={palette} empty={t('No documents found')} />
      ) : (
        <WorkspaceGroup palette={palette}>
          {pages.slice(0, 40).map(page => {
            const id = byId(page)
            const title = text(page.title) || t('Untitled')
            const spaceId = text(page.spaceId) || selectedSpaceId
            const kind = text(page.kind)
            return (
              <WorkspaceRow key={id} palette={palette} title={title} preview={kind === 'file' ? t('Files') : undefined}
                selected={chosen?.id === id}
                onPress={() => setChosen({ id, spaceId, title })} />
            )
          })}
        </WorkspaceGroup>
      )}
    </WorkspaceSheet>
  )
}

const styles = StyleSheet.create({
  spaceChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  modeCard: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8 },
  modeTitle: { fontSize: 15, fontWeight: '700' },
  modeButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
