/** Only server-authored structural metadata identifies a credit refusal. */
export const isCreditRefusalMessage = (metadata: Record<string, unknown> | undefined): boolean => {
  const notice = metadata?.orchestrationNotice
  return notice !== null && typeof notice === 'object' && !Array.isArray(notice)
    && (notice as { kind?: unknown }).kind === 'credits_exhausted'
}
