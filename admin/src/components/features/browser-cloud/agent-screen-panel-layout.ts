/**
 * The agent's browser panel's own constant, apart from the panel so the space
 * held for it while its code loads (`LazyAgentScreenPanel`) reads the same
 * preference.
 *
 * One width whichever face the column is wearing — the live viewer or the
 * idle card — so a browser starting up never moves a column the reader had
 * already sized.
 */
export const SCREEN_PANEL_WIDTH_STORAGE_KEY = 'nessie.agentScreenPanelWidth'
