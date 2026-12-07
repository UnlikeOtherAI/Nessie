import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { colors, workspaceDivider, WorkspaceIconButton, WorkspaceInput } from '../WorkspacePrimitives'
import { mailText } from './mailStrings'
import { EMPTY_MAIL_SEARCH, type ConnectedMailThreadFilter, type MailSearchFilters } from './mailTypes'

const FILTERS: ReadonlyArray<{ id: ConnectedMailThreadFilter; labelKey: string }> = [
  { id: 'all', labelKey: 'All' }, { id: 'unread', labelKey: 'Unread' },
  { id: 'flagged', labelKey: 'Flagged' }, { id: 'files', labelKey: 'Files' },
]

export function AndroidMailSearchHeader({
  palette, searchInput, searchOpen, searchFilters, filter,
  onChangeInput, onChangeFilters, onChangeFilter,
}: {
  palette: Record<string, string>
  searchInput: string
  searchOpen: boolean
  searchFilters: MailSearchFilters
  filter: ConnectedMailThreadFilter
  onChangeInput: (value: string) => void
  onChangeFilters: (next: MailSearchFilters) => void
  onChangeFilter: (next: ConnectedMailThreadFilter) => void
}) {
  const t = (key: string) => mailText(palette, key)
  const theme = colors(palette)
  const hasQuery = Boolean(
    searchInput || searchFilters.from || searchFilters.to || searchFilters.subject || searchFilters.since,
  )

  return (
    <View style={[styles.searchBox, workspaceDivider(palette)]}>
      <View style={styles.searchRow}>
        <WorkspaceInput palette={palette} value={searchInput} onChangeText={onChangeInput}
          placeholder={t('Search mail')} returnKeyType="search" style={styles.searchInput} />
        {hasQuery ? (
          <WorkspaceIconButton palette={palette} name="close" title={t('Clear filters')}
            onPress={() => { onChangeInput(''); onChangeFilters(EMPTY_MAIL_SEARCH) }} />
        ) : null}
      </View>
      {searchOpen ? (
        <View style={styles.advancedSearch}>
          <WorkspaceInput palette={palette} value={searchFilters.from}
            onChangeText={from => onChangeFilters({ ...searchFilters, from })} placeholder={t('From')} />
          <WorkspaceInput palette={palette} value={searchFilters.to}
            onChangeText={to => onChangeFilters({ ...searchFilters, to })} placeholder={t('To')} />
          <WorkspaceInput palette={palette} value={searchFilters.subject}
            onChangeText={subject => onChangeFilters({ ...searchFilters, subject })}
            placeholder={t('Subject')} />
          <WorkspaceInput palette={palette} value={searchFilters.since}
            onChangeText={since => onChangeFilters({ ...searchFilters, since })}
            placeholder={t('Since (YYYY-MM-DD)')} />
        </View>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterStrip}>
        {FILTERS.map(item => {
          const activeChip = filter === item.id
          return (
            <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: activeChip }}
              onPress={() => onChangeFilter(item.id)}
              style={[styles.filterChip, { backgroundColor: activeChip ? theme.accent : theme.controlSurface }]}>
              <Text style={[styles.filterText, { color: activeChip ? theme.onAccent : theme.ink }]}>
                {t(item.labelKey)}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  searchBox: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, gap: 8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  searchInput: { flex: 1 },
  advancedSearch: { gap: 6 },
  filterStrip: { flexDirection: 'row', gap: 8 },
  filterChip: { borderRadius: 100, paddingHorizontal: 14, paddingVertical: 6 },
  filterText: { fontSize: 13, fontWeight: '600' },
})
