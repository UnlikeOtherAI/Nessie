import type { TFunction } from 'i18next'
import type { ThinkingBlock } from '../../../facades/threads/thinking'

/**
 * What one thought-process line reads as, on the bubble's ticker, the compact
 * marker, the thread panel and the dialog alike. Platform activity and a
 * message the run read are fixed translated lines; a `message` block carries no
 * text of its own (`toThinkingBlocks`), so what a person wrote is never painted
 * here.
 */
export const thinkingLineLabel = (
  block: Pick<ThinkingBlock, 'kind' | 'text'>,
  t: TFunction<'channels'>,
): string => {
  if (block.kind === 'status') return t(`thinking.status.${block.text}`, { defaultValue: t('thinking.loading') })
  if (block.kind === 'message') return t('thinking.readingMessages')
  return block.text
}
