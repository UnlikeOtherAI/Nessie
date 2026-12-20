import type { ReactNode } from 'react'
import { View } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'

export interface NessieHTMLDocument {
  html: string
  javaScriptEnabled: false
  sharedCookiesEnabled: false
  thirdPartyCookiesEnabled: false
  allowFileAccess: false
  allowFileAccessFromFileURLs: false
  allowUniversalAccessFromFileURLs: false
  domStorageEnabled: false
  cacheEnabled: false
  mixedContentMode: 'never'
}

interface NessieHTMLPreviewProps {
  html: string
  height?: number
  style?: StyleProp<ViewStyle>
  allowRemoteImages?: boolean
  /** The app supplies its installed WebView and restricts top-level navigation to the initial load. */
  renderDocument: (document: NessieHTMLDocument) => ReactNode
}

export function NessieHTMLPreview({
  html, height = 320, style, allowRemoteImages = false, renderDocument,
}: NessieHTMLPreviewProps) {
  const imageSources = allowRemoteImages ? 'data: https: http:' : 'data:'
  const policy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';"
  const head = '<!doctype html><meta http-equiv="Content-Security-Policy" '
    + `content="${policy} img-src ${imageSources}">`
    + '<meta name="referrer" content="no-referrer">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  return (
    <View style={[{ height }, style]}>
      {renderDocument({
        html: head + html,
        javaScriptEnabled: false,
        sharedCookiesEnabled: false,
        thirdPartyCookiesEnabled: false,
        allowFileAccess: false,
        allowFileAccessFromFileURLs: false,
        allowUniversalAccessFromFileURLs: false,
        domStorageEnabled: false,
        cacheEnabled: false,
        mixedContentMode: 'never',
      })}
    </View>
  )
}
