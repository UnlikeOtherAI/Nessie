/**
 * The colours of the whole app. The theme service works them out
 * (`core/theme/palette.ts`), and the last ones are kept for the first frame of
 * the next cold start (`startupThemeSnapshot`).
 */
export type ThemeMessage = {
  type: 'theme'
  accent?: string
  accentStrong?: string
  background?: string
  chatColors?: Record<string, string>
  /** Kept with the colours, which look different while focus mode is on. */
  focusModeEnabled?: boolean
  headerSurface?: string
  headerText?: string
  inactive?: string
  /** The navigation list the creation control floats over. */
  listSurface?: string
  listText?: string
  listTextMuted?: string
  onAccent?: string
  scheme?: string
  surface?: string
  text?: string
  textMuted?: string
}

/** What the core and its services tell the frame around the screens (`ShellChrome`). */
export type NativeShellMessage =
  | ThemeMessage
  /** How many unread things wait in each section. One it leaves out has none. */
  | { type: 'nessie:attention'; badges?: Record<string, number> }
  /** What this person may create beside a message and a channel. */
  | { type: 'nessie:creation-options'; agent?: boolean; project?: boolean; ticket?: boolean; website?: boolean }
  /** The pictures of the projects that have a tab of their own. */
  | { type: 'nessie:project-shortcuts'; shortcuts?: unknown }
