/**
 * The fonts an email can be set in: Google Fonts, by family name, each with
 * the system stack a mail app falls back to where it will not load a web font
 * (Gmail and Outlook on Windows do not; Apple Mail and most phones do).
 *
 * This is the shortlist the picker opens on. The whole catalogue — every
 * family Google serves — is read from the Google Fonts API by the server and
 * searched here; see "What is still mocked" in the newsletter plan.
 */

export type FontCategory = 'display' | 'handwriting' | 'monospace' | 'sans-serif' | 'serif'

export type GoogleFont = { category: FontCategory; family: string }

const sans = (family: string): GoogleFont => ({ category: 'sans-serif', family })
const serif = (family: string): GoogleFont => ({ category: 'serif', family })
const display = (family: string): GoogleFont => ({ category: 'display', family })
const handwriting = (family: string): GoogleFont => ({ category: 'handwriting', family })
const monospace = (family: string): GoogleFont => ({ category: 'monospace', family })

export const GOOGLE_FONTS: readonly GoogleFont[] = [
  sans('Inter'), sans('Roboto'), sans('Open Sans'), sans('Lato'), sans('Montserrat'), sans('Poppins'),
  sans('Nunito'), sans('Nunito Sans'), sans('Raleway'), sans('Work Sans'), sans('Source Sans 3'), sans('DM Sans'),
  sans('Manrope'), sans('Rubik'), sans('Karla'), sans('Mulish'), sans('Figtree'), sans('Plus Jakarta Sans'),
  sans('Outfit'), sans('Urbanist'), sans('Quicksand'), sans('Josefin Sans'), sans('Cabin'), sans('Barlow'),
  sans('Oswald'), sans('Archivo'), sans('Public Sans'), sans('IBM Plex Sans'), sans('Noto Sans'), sans('Hind'),
  serif('Merriweather'), serif('Playfair Display'), serif('Lora'), serif('Source Serif 4'), serif('PT Serif'),
  serif('Libre Baskerville'), serif('Crimson Text'), serif('EB Garamond'), serif('Cormorant Garamond'),
  serif('Noto Serif'), serif('Spectral'), serif('Fraunces'), serif('DM Serif Display'), serif('Bitter'),
  serif('Domine'), serif('Cardo'), serif('Vollkorn'), serif('Literata'), serif('Newsreader'), serif('Zilla Slab'),
  display('Bebas Neue'), display('Anton'), display('Abril Fatface'), display('Lobster'), display('Righteous'),
  display('Alfa Slab One'), display('Fredoka'), display('Comfortaa'), display('Bangers'), display('Pacifico'),
  handwriting('Dancing Script'), handwriting('Caveat'), handwriting('Satisfy'), handwriting('Great Vibes'),
  handwriting('Kalam'), handwriting('Shadows Into Light'), handwriting('Indie Flower'), handwriting('Sacramento'),
  monospace('Roboto Mono'), monospace('Source Code Pro'), monospace('JetBrains Mono'), monospace('IBM Plex Mono'),
  monospace('Fira Code'), monospace('Space Mono'), monospace('Inconsolata'), monospace('Courier Prime'),
]

const FALLBACKS: Record<FontCategory, string> = {
  display: 'Impact, "Arial Black", sans-serif',
  handwriting: '"Brush Script MT", "Segoe Script", cursive',
  monospace: 'Menlo, Consolas, "Courier New", monospace',
  'sans-serif': '-apple-system, "Segoe UI", Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
}

export const findFont = (family: string): GoogleFont | null =>
  GOOGLE_FONTS.find((font) => font.family === family) ?? null

/** The CSS the email is set in: the family first, then what a reader without it sees. */
export const fontStack = (family: string): string => {
  const font = findFont(family)
  const fallback = FALLBACKS[font?.category ?? 'sans-serif']
  return family ? `"${family}", ${fallback}` : fallback
}

/** The system fallback alone, in words a person can read: what Gmail and Outlook show. */
export const fallbackName = (family: string): string => {
  const font = findFont(family)
  return (FALLBACKS[font?.category ?? 'sans-serif'].split(',')[0] ?? '').replaceAll('"', '').trim()
}

/** The stylesheet that loads a family, for the canvas and the readers that take web fonts. */
export const googleFontHref = (family: string): string =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replaceAll('%20', '+')}:wght@400;600;700&display=swap`

/** A plain contains match over the family and its category. */
export const matchesFontSearch = (font: GoogleFont, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || font.family.toLocaleLowerCase().includes(needle) || font.category.includes(needle)
}
