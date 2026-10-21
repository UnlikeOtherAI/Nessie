import type {
  CommsContactLanguagePolicy,
  CommsConversationDetail,
  CommsReplyTranslationSource,
} from '@nessie/schemas'

import { useTranslateMessage, useTranslateReply } from '../../../facades/comms/translation'
import { sharesBaseLanguage } from './LanguagePicker'

/** What a reply sends: its body, and the person's own words when that body is their translation. */
export type OutgoingReply = { body: string; translationSource?: CommsReplyTranslationSource }

/**
 * The language a reply goes out in while the conversation is being translated
 * (docs/standards/clients-translation.md): what the client asked for, else
 * the one language they are known to speak, else the language their latest
 * message was found to be in — and nothing when that is already the reader's
 * own, since there is then nothing to translate.
 */
export const replyLanguageFor = (
  policy: CommsContactLanguagePolicy | null,
  detected: string | null,
  readerLanguage: string | null,
): string | null => {
  const stated = policy?.preferredLanguage ?? policy?.languages[0] ?? null
  if (stated) return stated
  if (!detected || detected === 'und') return null
  return readerLanguage && sharesBaseLanguage(detected, readerLanguage) ? null : detected
}

/**
 * Outbound translation for the reply card. While the conversation is being
 * translated and the client's language is known, a reply is translated as it
 * goes out, with no review step: the person's original travels with it as its
 * `translationSource`, and its bubble shows both afterwards. A reply found to
 * be in the client's language already goes out as written.
 *
 * The language of the message being answered comes from the translation its
 * bubble already asked for; the same query key answers from the cache.
 */
export const useReplyTranslation = ({ conversationId, policy, replyToId, translation }: {
  conversationId: string
  policy: CommsContactLanguagePolicy | null
  replyToId: string | undefined
  translation: CommsConversationDetail['translation'] | undefined
}) => {
  const latest = useTranslateMessage(conversationId, replyToId ?? '',
    translation?.targetLanguage ?? null, Boolean(translation?.active && replyToId))
  const { isPending, mutateAsync } = useTranslateReply(conversationId)
  const language = translation?.active
    ? replyLanguageFor(policy, latest.data?.sourceLanguage ?? null, translation.targetLanguage)
    : null
  /** What goes out for `written`; rejects when it could not be translated, and then nothing is sent. */
  const outgoing = async (written: string): Promise<OutgoingReply> => {
    if (!language || !written.trim()) return { body: written }
    const result = await mutateAsync({ body: written, targetLanguage: language })
    if (sharesBaseLanguage(result.sourceLanguage, result.targetLanguage)) return { body: written }
    return {
      body: result.body,
      translationSource: {
        body: written,
        sourceLanguage: result.sourceLanguage,
        targetLanguage: result.targetLanguage,
      },
    }
  }
  return { language, outgoing, translating: isPending }
}
