import type { TableDetailResponse } from '@nessie/schemas'

// Decisions the Tables pages make from what the server served, kept apart
// from the components so a test can hold them.
// docs/plans/2026-11-17-team-databases/interface.md → "1. Tables" and "States of the grid"

/**
 * Import and New table sit in the list's page bar once the team has a table.
 * Before that the first-time screen's own two buttons are the only way in,
 * so the page offers one primary, not two.
 */
export const showsBarActions = (tableCount: number): boolean => tableCount > 0

/** The table holds as many rows as it may: Add row and Import rows are off, and the line above the grid says why. */
export const isTableFull = (detail: Pick<TableDetailResponse, 'table' | 'limits'>): boolean =>
  detail.table.rowCount >= detail.limits.maxRows
