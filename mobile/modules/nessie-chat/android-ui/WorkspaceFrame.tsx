import { useState, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { chatText } from './strings'
import type { WorkspaceProps } from './workspace-data'
import {
  ChatButton, colors, WorkspaceGroup, WorkspaceIconButton, WorkspaceSheet, workspaceStyles,
} from './WorkspacePrimitives'

export type Choice = { id: string; label: string; selected?: boolean; run: () => void }

/**
 * A native page's frame: the bar with Back, the page's name and what the page
 * offers, over its content. `trailing` puts one control of the page's own in
 * the bar in place of the More actions menu.
 */
export function WorkspaceFrame({ palette, action, title, children, menu = [], showBack = true, trailing }: {
  palette: Record<string, string>; action: WorkspaceProps['action']; title: string
  children: ReactNode; menu?: Choice[]; showBack?: boolean; trailing?: ReactNode
}) {
  const t = (key: string) => chatText(palette, key)
  const theme = colors(palette)
  const [more, setMore] = useState(false)
  return <View style={[workspaceStyles.fill, { backgroundColor: theme.surface }]} testID="nessie.native.chat">
    <View style={[styles.header, { backgroundColor: theme.rail }]}>
      {showBack ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
        onPress={() => action('back')} /> : <View style={styles.headerSpacer} />}
      <Text accessibilityRole="header" style={[styles.headerTitle, { color: theme.railInk }]}
        numberOfLines={1}>{title}</Text>
      {trailing ?? (menu.length ? <WorkspaceIconButton palette={palette} rail name="more-vert" title={t('More actions')}
        onPress={() => setMore(true)} /> : <View style={styles.headerSpacer} />)}
    </View>
    <View style={workspaceStyles.fill}>{children}</View>
    {more && <WorkspaceSheet palette={palette} title={t('More actions')} onClose={() => setMore(false)}>
      <WorkspaceGroup palette={palette}>
        {menu.map(choice => <ChatButton key={choice.id} palette={palette} title={choice.label}
          selected={choice.selected} row onPress={() => { setMore(false); choice.run() }} />)}
      </WorkspaceGroup>
    </WorkspaceSheet>}
  </View>
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6 },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  headerSpacer: { width: 44 },
})
