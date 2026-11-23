import { buildWebsiteChatSnippet } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useRemoveWebsiteChat, useRotateWebsiteChatKey } from '../../../../facades/comms/website-chat'
import { useRedirect } from '../../../../navigation/redirect'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Card } from '../../../shared/Card'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { CopyField } from '../../../shared/CopyField'
import { Disclosure } from '../../../shared/Disclosure'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import {
  buildWebsiteChatInstallPrompt,
  describeMomentAgo,
  hostnameOfOrigin,
  websiteChatApiOrigin,
} from './website-chat-snippet'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'

/** Reports a copy in place for two seconds, as `CopyField` does. */
const useCopied = () => {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2_000)
    return () => window.clearTimeout(timer)
  }, [copied])
  return { copied, setCopied }
}

/**
 * Step 5 — whether the bubble shows on websites at all, the one line of code,
 * the brief for an AI assistant editing the site, where the bubble was last
 * seen, and the rare things under folds.
 */
export const WebsiteChatInstallSection = ({ editor, endpointId }: {
  editor: WebsiteChatEditor
  endpointId: string
}) => {
  const { i18n, t } = useTranslation('websiteChat')
  const widget = editor.draft
  const snippet = buildWebsiteChatSnippet(widget.scriptUrl, widget.key)
  const origin = websiteChatApiOrigin(widget.scriptUrl)
  const prompt = useCopied()
  const rotate = useRotateWebsiteChatKey(endpointId)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const [rotateError, setRotateError] = useState('')

  const copyPrompt = () => {
    const text = buildWebsiteChatInstallPrompt(t, {
      corner: t(`look.corners.${widget.appearance.position}`),
      domains: widget.limits.allowedDomains,
      origin,
      snippet,
    })
    void navigator.clipboard?.writeText(text).then(() => prompt.setCopied(true), () => prompt.setCopied(false))
  }
  const rotateKey = async () => {
    setRotateError('')
    try {
      await rotate.mutateAsync()
    } catch {
      setRotateError(t('install.rotateError'))
    } finally {
      setConfirmRotate(false)
    }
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
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={copyPrompt} type="button">
          <Icon name="copy" size="sm" />
          {prompt.copied ? t('install.promptCopied') : t('install.copyPrompt')}
        </button>
      </div>
      <Disclosure label={t('install.csp')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('install.cspHelp', { origin })}</p>
      </Disclosure>
      <Disclosure data-testid="website-chat-advanced" label={t('install.advanced')}>
        <div className="grid gap-3">
          <CopyField label={t('install.key')} value={widget.key} />
          <p className="text-xs text-[color:var(--tx3)]">{t('install.keyHelp')}</p>
          <div>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={rotate.isPending}
              onClick={() => setConfirmRotate(true)}
              type="button"
            >
              {t('install.rotate')}
            </button>
          </div>
          {rotateError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{rotateError}</p> : null}
        </div>
      </Disclosure>
      <ConfirmDialog
        body={t('install.rotateBody')}
        confirmLabel={t('install.rotateConfirm')}
        onCancel={() => setConfirmRotate(false)}
        onConfirm={() => void rotateKey()}
        open={confirmRotate}
        title={t('install.rotateTitle')}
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
  const [error, setError] = useState('')
  const removeChat = async () => {
    setError('')
    try {
      await remove.mutateAsync()
      setConfirm(false)
      // The page is gone with the chat: it does not stay behind in the browser's history.
      redirect('/comms/accounts')
    } catch {
      setError(t('remove.error'))
      setConfirm(false)
    }
  }
  return (
    <section className="border-t border-[color:var(--sep)] pt-4">
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        disabled={remove.isPending}
        onClick={() => setConfirm(true)}
        type="button"
      >
        {t('remove.action')}
      </button>
      {error ? <p className="mt-2 text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <ConfirmDialog
        body={t('remove.body')}
        confirmLabel={t('remove.confirm')}
        destructive
        onCancel={() => setConfirm(false)}
        onConfirm={() => void removeChat()}
        open={confirm}
        title={t('remove.title', { label })}
      />
    </section>
  )
}
