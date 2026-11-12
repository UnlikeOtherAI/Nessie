import { useTranslation } from 'react-i18next'

import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { substituteSignature, type SignatureIdentity } from './signature-preview'

/**
 * How the signature will look at the bottom of an email: the substituted
 * template under the muted "--" separator mail clients draw before a
 * signature, so it reads as the tail of a message rather than a document of
 * its own. On a settings page it sits in a quiet frame of its own; inside an
 * email composer (`framed={false}`) the composer's frame is the letter.
 */
export const SignaturePreview = ({
  bodyMarkdown,
  framed = true,
  identity,
  label,
}: {
  bodyMarkdown: string
  framed?: boolean
  identity: SignatureIdentity
  label?: string
}) => {
  const { t } = useTranslation('emailSignatures')
  const substituted = substituteSignature(bodyMarkdown, identity).trim()
  const content = (
    <>
      <p aria-hidden="true" className="mb-1 text-sm text-[color:var(--tx3)]">--</p>
      {substituted ? (
        <div className="kb-prose text-sm">
          <MessageMarkdown renderInlineText={(text) => text} resolveAttachmentImages>
            {substituted}
          </MessageMarkdown>
        </div>
      ) : (
        <p className="text-sm text-[color:var(--tx3)]">{t('preview.empty')}</p>
      )}
    </>
  )
  return (
    <div className="min-w-0">
      {label ? (
        <p className="mb-1 text-xs font-medium text-[color:var(--tx3)]">{label}</p>
      ) : null}
      {framed ? (
        <div className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-4 py-3">{content}</div>
      ) : content}
    </div>
  )
}
