import { Trans, useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { CopyAddress } from './CopyAddress'

type ConnectItRowProps = {
  heading: string
  nessieAddress: string
  onAddComputer: () => void
}

/** What to do once the app is on the machine: the same words on every install surface. */
export const ConnectItRow = ({ heading, nessieAddress, onAddComputer }: ConnectItRowProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[color:var(--sep)] pt-5">
      <div className="grid max-w-xl gap-1.5">
        <SectionLabel as="div" size="sm">{heading}</SectionLabel>
        <p className="text-sm text-[color:var(--tx2)]">
          <Trans
            components={{ addr: <CopyAddress address={nessieAddress} />, strong: <strong className="text-[color:var(--tx)]" /> }}
            i18nKey="connectRow.body"
            ns="computersHome"
          />
        </p>
      </div>
      <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onAddComputer} type="button">
        <Icon name="plus" size="sm" />
        {t('addComputer')}
      </button>
    </div>
  )
}
