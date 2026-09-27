import type { ReactNode } from 'react'
import { useScreenBarPublisher } from '../../navigation/useScreenBar'
import type { ScreenBar } from '../../navigation/screen-bar'

// The contextual list is the page at a phone tab root. It has no web page
// header, but the iPhone's native bar still needs a descriptor for this layer
// after a cold start or WebView reload to show the workspace/account lanes.
const ROOT_BAR: ScreenBar = { actions: [], back: null, title: '' }

export const PhoneContextualRoot = ({ children }: { children: ReactNode }) => {
  useScreenBarPublisher(ROOT_BAR)
  return (
    <div className="flex h-full min-w-0 flex-1 overflow-clip bg-[color:var(--main)] [&>aside]:w-full [&>aside]:border-r-0">
      {children}
    </div>
  )
}
