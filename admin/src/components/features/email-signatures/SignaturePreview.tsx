import { useTranslation } from 'react-i18next'

import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { substituteSignature, type SignatureIdentity } from './signature-preview'

/**
 * How the signature will look at the bottom of an email: the substituted
 * template over a quiet frame, under the muted "--" separator mail clients
 * draw before a signature, so it reads as the tail of a message rather than a
 * document of its own.
 */
export const SignaturePreview = ({
  bodyMarkdown,
  identity,
  label,
}: {
  bodyMarkdown: string
  identity: SignatureIdentity
  label?: string
}) => {
  const { t } = useTranslation('emailSignatures')
  const substituted = substituteSignature(bodyMarkdown, identity).trim()
  return (
    <div className="min-w-0">
      {label ? (
        <p className="mb-1 text-xs font-medium text-[color:var(--tx3)]">{label}</p>
      ) : null}
      <div className="rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-4 py-3">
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
      </div>
    </div>
  )
}
