import { buildWebsiteChatSnippet } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useRemoveWebsiteChat, useRotateWebsiteChatKey } from '../../../../facades/comms/website-chat'
import { useRedirect } from '../../../../navigation/redirect'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Card } from '../../../shared/Card'
import { ConfirmMutationDialog } from '../../../shared/ConfirmMutationDialog'
import { CopyField } from '../../../shared/CopyField'
import { Disclosure } from '../../../shared/Disclosure'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'
import {
  buildWebsiteChatInstallPrompt,
  describeMomentAgo,
  hostnameOfOrigin,
  websiteChatApiOrigin,
} from './website-chat-snippet'

/** Step 5 — visibility switch, embed snippet, AI brief, last seen, and key rotation. */
export const WebsiteChatInstallSection = ({ editor, endpointId }: {
  editor: WebsiteChatEditor
  endpointId: string
}) => {
  const { i18n, t } = useTranslation('websiteChat')
  const widget = editor.draft
  const snippet = buildWebsiteChatSnippet(widget.scriptUrl, widget.key)
  const origin = websiteChatApiOrigin(widget.scriptUrl)
  const [promptCopied, setPromptCopied] = useState(false)
  const rotate = useRotateWebsiteChatKey(endpointId)
  const [confirmRotate, setConfirmRotate] = useState(false)

  useEffect(() => {
    if (!promptCopied) return undefined
    const timer = window.setTimeout(() => setPromptCopied(false), 2_000)
    return () => window.clearTimeout(timer)
  }, [promptCopied])

  const copyPrompt = () => {
    const text = buildWebsiteChatInstallPrompt(t, {
      corner: t(`look.corners.${widget.appearance.position}`),
      domains: widget.limits.allowedDomains,
      origin,
      snippet,
    })
    void navigator.clipboard?.writeText(text).then(() => setPromptCopied(true), () => setPromptCopied(false))
  }
  const seenHost = widget.seen.lastOrigin ? hostnameOfOrigin(widget.seen.lastOrigin) ?? widget.seen.lastOrigin : null

  return (
    <SetupStep done={Boolean(widget.seen.lastSeenAt)} number={5} testId="website-chat-install" title={t('install.title')}>
      <Card as="div" className="settings-group-rows" variant="section">
        <SettingsRow
          description={widget.limits.hiddenOnWebsites ? t('install.shownOffHelp') : t('install.shownHelp')}
          title={t('install.shown')}
        >
          <Switch
            checked={!widget.limits.hiddenOnWebsites}
            label={t('install.shown')}
            onChange={(shown) => editor.change('limits', { hiddenOnWebsites: !shown }, 'now')}
          />
        </SettingsRow>
      </Card>
      <p className="text-sm text-[color:var(--tx2)]" data-testid="website-chat-seen">
        {widget.seen.lastSeenAt && seenHost
          ? t('install.seen.live', { domain: seenHost, when: describeMomentAgo(widget.seen.lastSeenAt, i18n.language) })
          : t('install.seen.never')}
      </p>
      <div className="grid gap-1.5">
        <CopyField label={t('install.snippetLabel')} value={snippet} />
        <p className="text-sm text-[color:var(--tx2)]">{t('install.snippetHelp')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-[color:var(--tx)]">{t('install.ai')}</span>
        <Button compact onClick={copyPrompt}>
          <Icon name="copy" size="sm" />
          {promptCopied ? t('install.promptCopied') : t('install.copyPrompt')}
        </Button>
      </div>
      <Disclosure label={t('install.csp')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('install.cspHelp', { origin })}</p>
      </Disclosure>
      <Disclosure data-testid="website-chat-advanced" label={t('install.advanced')}>
        <div className="grid gap-3">
          <CopyField label={t('install.key')} value={widget.key} />
          <p className="text-xs text-[color:var(--tx3)]">{t('install.keyHelp')}</p>
          <div>
            <Button compact disabled={rotate.isPending} onClick={() => setConfirmRotate(true)}>
              {t('install.rotate')}
            </Button>
          </div>
        </div>
      </Disclosure>
      <ConfirmMutationDialog
        body={t('install.rotateBody')}
        confirmLabel={t('install.rotateConfirm')}
        destructive={false}
        errorFallback={t('install.rotateError')}
        mutation={rotate}
        onClose={() => setConfirmRotate(false)}
        open={confirmRotate}
        title={t('install.rotateTitle')}
        variables={undefined}
      />
    </SetupStep>
  )
}

/** The end of the page: taking the bubble off the site, with what stays. */
export const WebsiteChatRemoveSection = ({ endpointId, label }: { endpointId: string; label: string }) => {
  const { t } = useTranslation('websiteChat')
  const redirect = useRedirect()
  const remove = useRemoveWebsiteChat(endpointId)
  const [confirm, setConfirm] = useState(false)
  return (
    <section className="border-t border-[color:var(--sep)] pt-4">
      <Button compact disabled={remove.isPending} onClick={() => setConfirm(true)}>
        {t('remove.action')}
      </Button>
      <ConfirmMutationDialog
        body={t('remove.body')}
        confirmLabel={t('remove.confirm')}
        errorFallback={t('remove.error')}
        mutation={remove}
        onClose={() => setConfirm(false)}
        onSuccess={() => redirect('/comms/accounts')}
        open={confirm}
        title={t('remove.title', { label })}
        variables={undefined}
      />
    </section>
  )
}
