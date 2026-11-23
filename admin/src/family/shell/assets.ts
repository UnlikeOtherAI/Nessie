// The family's images live in `admin/public/family/` (logo/, helpers/,
// avatars/). They are served beside the admin, so an address is built from the
// admin's own base path, which is `/` locally and `/app/` on the family host.
const basePath = (): string => import.meta.env?.BASE_URL ?? '/'

export const familyAsset = (path: string): string => `${basePath().replace(/\/?$/, '/')}family/${path}`

/** The family helpers that have a portrait in `public/family/helpers/`. */
export const FAMILY_HELPERS = [
  'nessie', 'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas',
] as const

export type FamilyHelperName = (typeof FAMILY_HELPERS)[number]

/** The 128 px portrait for small sizes, the 512 px one for anything larger. */
export const helperPortraitUrl = (helper: FamilyHelperName, size: number): string =>
  familyAsset(`helpers/${helper}-${size > 128 ? 512 : 128}.webp`)
