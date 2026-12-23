import { useCallback, useEffect } from 'react'

/**
 * Reads a sentence aloud in the page's language with the browser's own voice,
 * for somebody who cannot read yet. A new sentence stops the one before it,
 * and leaving the page stops it too. Null where the browser has no voice, so
 * the page does not offer what it cannot do.
 */
export const useReadAloud = (language: string): ((text: string) => void) | null => {
  const voice = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
  useEffect(() => () => voice?.cancel(), [voice])
  const say = useCallback((text: string) => {
    if (!voice) return
    voice.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = language
    voice.speak(utterance)
  }, [language, voice])
  return voice ? say : null
}
