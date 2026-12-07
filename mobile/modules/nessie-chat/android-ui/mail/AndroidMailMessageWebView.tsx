import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useMemo, useState } from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import WebView from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import { colors } from '../WorkspacePrimitives'
import {
  buildSandboxedEmailHtml, estimateEmailHtmlHeight, hasRemoteImagesInHtml, splitPlainTextQuotes,
} from './mailHtmlDocument'
import { mailText } from './mailStrings'

export function AndroidMailMessageWebView({
  body, bodyFormat, blockedRemoteContent, palette, onComposeMailto,
}: {
  body: string
  bodyFormat: 'text' | 'html'
  blockedRemoteContent: boolean
  palette: Record<string, string>
  onComposeMailto?: (email: string) => void
}) {
  const t = (key: string) => mailText(palette, key)
  const theme = colors(palette)
  const [loadRemoteImages, setLoadRemoteImages] = useState(false)
  const [darkPaper, setDarkPaper] = useState(false)
  const [expandedHeight, setExpandedHeight] = useState(false)
  const [showQuotes, setShowQuotes] = useState(false)

  const hasBlockedRemote = useMemo(
    () => bodyFormat === 'html' && (blockedRemoteContent || hasRemoteImagesInHtml(body)),
    [blockedRemoteContent, body, bodyFormat],
  )

  const html = useMemo(
    () => (bodyFormat === 'html' ? buildSandboxedEmailHtml(body, { loadRemoteImages, darkPaper }) : ''),
    [body, bodyFormat, darkPaper, loadRemoteImages],
  )

  const height = useMemo(() => {
    if (bodyFormat !== 'html') return 0
    const base = estimateEmailHtmlHeight(body)
    return expandedHeight ? Math.max(base, 540) : base
  }, [body, bodyFormat, expandedHeight])

  const { mainText, quotedText } = useMemo(
    () => (bodyFormat === 'text' ? splitPlainTextQuotes(body) : { mainText: '', quotedText: '' }),
    [body, bodyFormat],
  )

  const handleRequest = (request: ShouldStartLoadRequest): boolean => {
    const url = request.url || ''
    if (url === 'about:blank' || url.startsWith('data:text/html')) return true
    if (url.toLowerCase().startsWith('mailto:')) {
      const target = url.slice(7).split('?')[0]?.trim()
      if (target && onComposeMailto) onComposeMailto(target)
      return false
    }
    if (/^https?:\/\//i.test(url)) {
      void Linking.openURL(url).catch(() => undefined)
    }
    return false
  }

  if (bodyFormat === 'text') {
    return (
      <View style={styles.textWrap}>
        <Text selectable style={[styles.plainText, { color: theme.ink }]}>{mainText || body}</Text>
        {quotedText ? (
          <View style={styles.quoteBlock}>
            <Pressable accessibilityRole="button" onPress={() => setShowQuotes(v => !v)}
              style={[styles.quotePill, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
              <Text style={[styles.quotePillText, { color: theme.muted }]}>
                {showQuotes ? t('Hide quoted text') : `••• ${t('Show quoted text')}`}
              </Text>
            </Pressable>
            {showQuotes ? (
              <Text selectable style={[styles.quotedText, { color: theme.muted, borderLeftColor: theme.divider }]}>
                {quotedText}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <View style={styles.htmlWrap}>
      {hasBlockedRemote && !loadRemoteImages ? (
        <View style={[styles.shieldBanner, { backgroundColor: theme.controlSurface, borderColor: theme.divider }]}>
          <MaterialIcons name="privacy-tip" size={18} color={theme.warning} />
          <Text style={[styles.shieldText, { color: theme.ink }]}>
            {t('Remote images were blocked to protect your privacy')}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => setLoadRemoteImages(true)}
            style={[styles.shieldBtn, { backgroundColor: theme.accent }]}>
            <Text style={[styles.shieldBtnText, { color: theme.onAccent }]}>{t('Load Remote Images')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.toolbar}>
        <Pressable accessibilityRole="button" onPress={() => setDarkPaper(v => !v)}
          style={[styles.toolChip, { backgroundColor: theme.controlSurface }]}>
          <MaterialIcons name={darkPaper ? 'wb-sunny' : 'nightlight-round'} size={15} color={theme.muted} />
          <Text style={[styles.toolText, { color: theme.muted }]}>
            {t(darkPaper ? 'Light paper' : 'Dark paper')}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setExpandedHeight(v => !v)}
          style={[styles.toolChip, { backgroundColor: theme.controlSurface }]}>
          <MaterialIcons name={expandedHeight ? 'unfold-less' : 'unfold-more'} size={15} color={theme.muted} />
          <Text style={[styles.toolText, { color: theme.muted }]}>
            {t(expandedHeight ? 'Fit message' : 'Expand message')}
          </Text>
        </Pressable>
      </View>

      <View style={[styles.webBox, { height, borderColor: theme.divider }]}>
        <WebView
          source={{ html }}
          javaScriptEnabled={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          domStorageEnabled={false}
          thirdPartyCookiesEnabled={false}
          sharedCookiesEnabled={false}
          cacheEnabled={false}
          mixedContentMode="never"
          originWhitelist={['about:blank', 'data:*']}
          nestedScrollEnabled
          onShouldStartLoadWithRequest={handleRequest}
          style={[styles.webview, { backgroundColor: darkPaper ? '#141923' : '#ffffff' }]}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  textWrap: { gap: 8 },
  plainText: { fontSize: 15, lineHeight: 22 },
  quoteBlock: { gap: 6 },
  quotePill: {
    alignSelf: 'flex-start', borderRadius: 100, borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  quotePillText: { fontSize: 12, fontWeight: '600' },
  quotedText: { fontSize: 14, lineHeight: 20, paddingLeft: 10, borderLeftWidth: 2 },
  htmlWrap: { gap: 8 },
  shieldBanner: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8,
    padding: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth,
  },
  shieldText: { flex: 1, fontSize: 13, minWidth: 160 },
  shieldBtn: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  shieldBtnText: { fontSize: 12, fontWeight: '700' },
  toolbar: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  toolChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5,
  },
  toolText: { fontSize: 12, fontWeight: '600' },
  webBox: { borderRadius: 10, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  webview: { flex: 1 },
})
