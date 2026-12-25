import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readStored, writeStored } from '../../../../lib/draft-storage'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { useOptionalColumnFit } from '../../../../navigation/useOptionalColumnFit'

/** The chat stands beside the design only where both stay usable; narrower, it covers it. */
const CHAT_BESIDE_MIN_WIDTH = 800
const CHAT_BESIDE_KEY = 'nessie.htmlFileChat'
// The design is what the pane is for: the chat starts slim, and can be dragged between these.
const CHAT_WIDTH_KEY = 'nessie.htmlFileChatWidth'
const CHAT_WIDTH = 336
const CHAT_MIN_WIDTH = 280
const CHAT_MAX_WIDTH = 560

/**
 * Where the designer's chat stands in a design. Beside it, the chat is there
 * unless the person put it away, and that choice is remembered for every
 * design. Where it would cover the design it opens only when asked for.
 */
export const useDesignChat = (available: boolean) => {
  const { t } = useTranslation('knowledgeContent')
  const { fits, ref: fitRef, width: paneWidth } = useOptionalColumnFit(CHAT_BESIDE_MIN_WIDTH)
  const beside = fits === true
  const [besideChoice, setBesideChoice] = useState(() => readStored(CHAT_BESIDE_KEY) !== false)
  const [coverOpen, setCoverOpen] = useState(false)
  const [chosenWidth, setChosenWidth] = useState(() => {
    const stored = readStored(CHAT_WIDTH_KEY)
    return typeof stored === 'number' ? stored : CHAT_WIDTH
  })
  // Never more than 45% of the pane, however wide the person once made it.
  const max = Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, Math.floor((paneWidth ?? 0) * 0.45)))
  const shown = available && fits !== null && (beside ? besideChoice : coverOpen)
  const show = (next: boolean) => {
    if (!beside) return setCoverOpen(next)
    setBesideChoice(next)
    writeStored(CHAT_BESIDE_KEY, next)
  }
  useLocalBack({ active: shown && !beside, id: 'overlay:html-agent', label: t('htmlWorkbench.agent.back'),
    onBack: () => setCoverOpen(false), priority: 40 })
  return {
    beside, fitRef, max, min: CHAT_MIN_WIDTH, show, shown, width: Math.min(max, Math.max(CHAT_MIN_WIDTH, chosenWidth)),
    resize: (next: number, commit: boolean) => {
      setChosenWidth(next)
      if (commit) writeStored(CHAT_WIDTH_KEY, next)
    },
  }
}

export type DesignChat = ReturnType<typeof useDesignChat>
