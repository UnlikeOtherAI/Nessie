import type { TFunction } from 'i18next'

import { isFamilyRecruitKey, type FamilyRecruitKey } from '../helpers/helper-copy'
import type { FamilyChat } from './chat-list'

/** Whose starters: the person's own Nessie, or a helper the family has words for. */
export type StarterKey = FamilyRecruitKey | 'nessie'

export const STARTER_KEYS: readonly StarterKey[] = [
  'nessie', 'digit', 'lingo', 'atom', 'sage', 'coach', 'basil', 'tick', 'clip', 'atlas',
]

/** Three things to ask, per helper. One case per key, so every key is a literal the translation lint checks. */
export const startersOf = (key: StarterKey, t: TFunction<'family-chat'>): string[] => {
  switch (key) {
    case 'nessie': return [t('starters.nessie.one'), t('starters.nessie.two'), t('starters.nessie.three')]
    case 'digit': return [t('starters.digit.one'), t('starters.digit.two'), t('starters.digit.three')]
    case 'lingo': return [t('starters.lingo.one'), t('starters.lingo.two'), t('starters.lingo.three')]
    case 'atom': return [t('starters.atom.one'), t('starters.atom.two'), t('starters.atom.three')]
    case 'sage': return [t('starters.sage.one'), t('starters.sage.two'), t('starters.sage.three')]
    case 'coach': return [t('starters.coach.one'), t('starters.coach.two'), t('starters.coach.three')]
    case 'basil': return [t('starters.basil.one'), t('starters.basil.two'), t('starters.basil.three')]
    case 'tick': return [t('starters.tick.one'), t('starters.tick.two'), t('starters.tick.three')]
    case 'clip': return [t('starters.clip.one'), t('starters.clip.two'), t('starters.clip.three')]
    case 'atlas': return [t('starters.atlas.one'), t('starters.atlas.two'), t('starters.atlas.three')]
  }
}

/**
 * Whose starters a chat shows: the person's own Nessie, or the one helper of a
 * one-to-one chat the family has words for. A chat with people in it, with
 * several helpers, or with a helper the family named itself has none. Decided
 * from what the chat is, never from a name.
 */
export const starterKeyOf = (
  chat: Pick<FamilyChat, 'helpers' | 'kind' | 'people' | 'personalAssistant'>,
): StarterKey | null => {
  if (chat.kind !== 'helper' || chat.people.length > 0) return null
  if (chat.personalAssistant) return 'nessie'
  const key = chat.helpers.length === 1 ? chat.helpers[0]!.recruitKey : undefined
  return key && isFamilyRecruitKey(key) ? key : null
}
