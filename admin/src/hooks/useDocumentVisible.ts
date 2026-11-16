import { useEffect, useState } from 'react'

/**
 * Whether the page is in front of the person: false for a background tab or a
 * minimised window. What is drawn while it is false has not been looked at.
 */
export const useDocumentVisible = (): boolean => {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}
