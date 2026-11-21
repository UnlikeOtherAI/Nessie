const uuid = (serial: number) => `a2000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
export const PERSON = uuid(1)
export const TEAM = uuid(2)
export const SPACE = uuid(3)
export const INLINE_IMAGE = uuid(4)
export const PAGE = uuid(5)
export const STALLED_PAGE = uuid(6)
export const TITLE = 'Workshop schedule'
export const SHARER = 'Alex Rivera'
export const NOW = '2026-11-21T10:00:00.000Z'
