import type { WebsiteChatMark } from '@nessie/schemas'

/*
 * The six marks the bubble can carry, as path data on a 24 × 24 grid. They
 * are drawn as outline strokes (stroke-width 2, round caps and joins, no
 * fill) by `svgMark` in dom.ts; the admin's mark picker draws the same
 * record so the choice looks exactly like the bubble.
 */
export const WEBSITE_CHAT_MARK_PATHS: Record<WebsiteChatMark, string> = {
  chat: 'M8 4h8a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-5l-5 4v-4.5A4 4 0 0 1 4 13V8a4 4 0 0 1 4-4z',
  help: 'M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18zM9.5 9.3a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.1.9-1.1 1.9M12 17v.01',
  message: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 7l9 6 9-6',
  sparkle: 'M12 3c.5 4.7 4.3 8.5 9 9-4.7.5-8.5 4.3-9 9-.5-4.7-4.3-8.5-9-9 4.7-.5 8.5-4.3 9-9z',
  headset:
    'M4 14v-2a8 8 0 0 1 16 0v2M3 15a2 2 0 0 1 2-2h1a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2v-2z'
    + 'M21 15a2 2 0 0 0-2-2h-1a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h1a2 2 0 0 0 2-2v-2zM19 19v.5a2.5 2.5 0 0 1-2.5 2.5H13',
  wave:
    'M8 12V6a1.5 1.5 0 0 1 3 0v5M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5.5a1.5 1.5 0 0 1 3 0V12'
    + 'M17 12V8a1.5 1.5 0 0 1 3 0v6.5a7.5 7.5 0 0 1-7.5 7.5h-1.3a7 7 0 0 1-5.7-2.9L3 15.3a1.7 1.7 0 0 1 2.7-2L8 16',
}

/** The × the mark crossfades to while the panel is open. */
export const CLOSE_MARK_PATH = 'M6 6l12 12M18 6L6 18'

/** The arrow on the round send button. */
export const SEND_MARK_PATH = 'M12 19V5M6 11l6-6 6 6'
