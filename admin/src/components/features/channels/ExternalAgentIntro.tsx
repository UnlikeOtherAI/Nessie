import { useTranslation } from 'react-i18next'
import type { ExternalAgentIdentity } from '../../../facades/integrations/hooks'
import { IdentityTile } from '../../primitives/IdentityTile'
import { ConversationStarters } from '../../shared/ConversationStarters'

// The empty-state for a first-class external-agent DM (DeepSignal, ...): a
// function-first identity (non-human product glyph + name + one-line
// description) and 2–4 clickable conversation starters that send on click.
// Everything is sourced from the product's plugin manifest, so a second
// external agent renders here with no code change.

type ExternalAgentIntroProps = {
  identity: ExternalAgentIdentity
  onSelectStarter: (prompt: string) => void
}

export const ExternalAgentIntro = ({
  identity,
  onSelectStarter,
}: ExternalAgentIntroProps) => {
  const { t } = useTranslation('channels')
  return (
  <div className="p-5">
    <div className="admin-card flex flex-col gap-4 p-5">
      <div className="flex items-start gap-3">
        <IdentityTile
          background="var(--accent-soft)"
          color="var(--thinking)"
          fallback={{
            kind: 'glyph',
            glyph: identity.iconGlyph ?? identity.name.slice(0, 1).toUpperCase(),
          }}
          imageUrl={null}
          label={identity.name}
          size={44}
        />
        <div className="min-w-0">
          <div className="text-base font-bold text-[var(--tx)]">{identity.name}</div>
          {identity.description ? (
            <p className="mt-0.5 text-sm leading-6 text-[var(--tx2)]">
              {identity.description}
            </p>
          ) : null}
        </div>
      </div>

      {identity.conversationStarters.length > 0 ? (
        <ConversationStarters label={t('externalAgent.tryAsking')} onSelect={onSelectStarter}
          starters={identity.conversationStarters.map((prompt) => ({ label: prompt }))} />
      ) : null}
    </div>
  </div>
  )
}
