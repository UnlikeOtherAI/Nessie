/**
 * How long a person may stop before the version their autosaves collapse into
 * is closed (docs/standards/design-system.md → "Settings save as they
 * change"). Documents, Markdown files, an agent's instruction files and
 * dashboard layouts all read it from here, and each decides it from the
 * version's stored timestamp, so every replica reaches the same answer.
 */
export const VERSION_QUIET_WINDOW_MS = 10 * 60_000
