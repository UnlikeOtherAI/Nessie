import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../primitives/TabBar'
import type { SignaturePreviewContentProps } from './SignaturePreviewContent'

const SignaturePreviewContent = lazy(() => import('./SignaturePreviewContent'))

export const SignaturePreview = ({ label, previewWidths = false, ...content }:
  Omit<SignaturePreviewContentProps, 'maxWidth'> & { label?: string; previewWidths?: boolean }) => {
  const { t } = useTranslation('emailSignatures')
  const [width, setWidth] = useState('desktop')
  return (
    <div className="grid min-w-0 gap-2" data-testid="signature-preview">
      {label ? <p className="text-xs font-medium text-[color:var(--tx3)]">{label}</p> : null}
      {previewWidths ? (
        <TabBar ariaLabel={t('panel.previewTitle')} items={[
          { value: 'desktop', label: t('preview.desktop') }, { value: 'phone', label: t('preview.phone') },
        ]} onChange={setWidth} role="radiogroup" value={width} />
      ) : null}
      <Suspense fallback={null}>
        <SignaturePreviewContent {...content} maxWidth={previewWidths ? (width === 'phone' ? 360 : 600) : undefined} />
      </Suspense>
    </div>
  )
}
