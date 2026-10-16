import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../shared/Dialog'
import type { MentionInviteController, MentionInvitePrompt } from './useMentionInviteGate'

type TranslateInviteCopy = (key: string, options: { count?: number; names?: string; channel?: string }) => string

/** The question's words, kept apart from the shell so they can be read in a test. */
export const mentionInviteCopy = (
  prompt: MentionInvitePrompt,
  t: TranslateInviteCopy,
  locale: string,
  unknownUser: string,
) => {
  const names = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' })
    .format(prompt.outsiders.map((person) => person.displayName ?? unknownUser))
  const count = prompt.outsiders.length
  return {
    title: t('child.mentionInvite.title', { count, names, channel: prompt.channelLabel }),
    body: t('child.mentionInvite.body', { count, names, channel: prompt.channelLabel }),
    withoutInvite: t('child.mentionInvite.withoutInvite', {}),
    refusal: prompt.canInvite ? null : t('child.mentionInvite.refusal', {}),
  }
}

export const MentionInviteDialogBody = ({
  controller,
  prompt,
}: {
  controller: MentionInviteController
  prompt: MentionInvitePrompt
}) => {
  const { t, i18n } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const copy = mentionInviteCopy(prompt, (key, options) => t(key, options), i18n.language, common('unknownUser'))
  return (
    <>
      <p className="text-sm text-[color:var(--tx2)]">{copy.body}</p>
      <p className="mt-2 text-sm text-[color:var(--tx3)]">{copy.withoutInvite}</p>
      {copy.refusal ? (
        <p className="mt-3 text-sm text-[color:var(--tx2)]" data-testid="mention-invite-refusal">
          {copy.refusal}
        </p>
      ) : null}
      {controller.error ? (
        <p className="mt-3 text-sm text-[color:var(--danger)]" role="alert">
          {controller.error}
        </p>
      ) : null}
    </>
  )
}

/**
 * Asked before a draft that @mentions people who cannot read a private or
 * protected channel is sent. Focus opens on Cancel: inviting hands over the
 * channel's history, so it is never completable by pressing Enter on arrival.
 */
export const MentionInviteDialog = ({ controller }: { controller: MentionInviteController }) => {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const { t, i18n } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { prompt, pending } = controller
  if (!prompt) return null
  const copy = mentionInviteCopy(prompt, (key, options) => t(key, options), i18n.language, common('unknownUser'))

  return (
    <Dialog
      dismissDisabled={pending}
      initialFocusRef={cancelRef}
      onClose={controller.onCancel}
      open
      title={copy.title}
    >
      <MentionInviteDialogBody controller={controller} prompt={prompt} />
      <div className="flex flex-wrap justify-end gap-2 pt-5">
        <button
          ref={cancelRef}
          className="admin-button admin-button-secondary"
          data-testid="mention-invite-cancel"
          disabled={pending}
          onClick={controller.onCancel}
          type="button"
        >
          {t('child.mentionInvite.cancel')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          data-testid="mention-invite-send-without"
          disabled={pending}
          onClick={controller.onSendWithoutInviting}
          type="button"
        >
          {t('child.mentionInvite.sendWithout')}
        </button>
        {prompt.canInvite ? (
          <button
            className="admin-button admin-button-primary"
            data-testid="mention-invite-confirm"
            disabled={pending}
            onClick={controller.onInviteAndSend}
            type="button"
          >
            {pending ? t('child.mentionInvite.inviting') : t('child.mentionInvite.inviteAndSend')}
          </button>
        ) : null}
      </div>
    </Dialog>
  )
}
