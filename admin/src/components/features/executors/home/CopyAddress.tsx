import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'

/** The address Nessie Computer asks for before it shows a code, copied in one press. */
export const CopyAddress = ({ address }: { address: string }) => {
  const { t } = useTranslation('computersHome')
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_800)
    } catch { setCopied(false) }
  }
  return (
    <span className="inline-flex w-full min-w-0 max-w-xl items-center gap-3 rounded-md border border-[color:var(--sep)]
      bg-[color:var(--panel)] py-0.5 pl-2 pr-1 align-middle font-mono text-[13px] text-[color:var(--tx)]">
      <span className="min-w-0 flex-1 break-all">{address}</span>
      <button aria-label={t('copyAddress', { address })} className="admin-button admin-button-secondary shrink-0 !px-1.5 !py-1"
        onClick={() => void copy()} type="button">
        <Icon name={copied ? 'check' : 'copy'} size="sm" />
      </button>
    </span>
  )
}
