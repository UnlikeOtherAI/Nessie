import { StoryCopyProvider } from '@nessie/sign-in-surface'
import type { ReactNode } from 'react'

import { useCopy } from './catalog'

/** The animated product windows inside speak the visitor's language. */
export const SceneCopy = ({ children }: { children: ReactNode }) => (
  <StoryCopyProvider copy={useCopy('scenes')}>{children}</StoryCopyProvider>
)
