import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormFieldControl } from '../../../shared/FormField'

export function CashReceiptOriginal({ file, invalid, canUse, onChange }: {
  file?: File; invalid: boolean; canUse: () => boolean; onChange: (file?: File) => void
}) {
  const { t } = useTranslation('finance')
  const field = useFormFieldControl()
  const original = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string>()
  useEffect(() => {
    if (!file || invalid || !['image/jpeg', 'image/png'].includes(file.type)) {
      setPreview(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file, invalid])

  return <>
    <div className="hidden [@media(any-pointer:coarse)]:block">
      <button type="button" className="admin-button admin-button-secondary min-h-11"
        disabled={!canUse()} onClick={() => { if (canUse()) camera.current?.click() }}>
        {t('cash.photographReceipt')}
      </button>
      <input type="file" ref={camera} hidden accept="image/jpeg,image/png" capture="environment"
        onChange={event => {
          const photo = event.currentTarget.files?.[0]
          if (!photo || !original.current || !canUse()) return
          // FileList is live. Clearing the camera input must not clear the visible required field.
          const selection = new DataTransfer()
          selection.items.add(photo)
          original.current.files = selection.files
          onChange(photo)
          event.currentTarget.value = ''
        }} />
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="finance-receipt-picker admin-button admin-button-secondary admin-button-wrap">
        <span aria-hidden="true">{t(file ? 'intakeFiles.replaceOriginal' : 'cash.chooseOriginal')}</span>
        <input id={field?.id} ref={original} type="file" disabled={!canUse()} required={!file}
          aria-label={field ? undefined : t('cash.original')} aria-invalid={invalid || undefined}
          aria-describedby={field?.describedBy} accept="application/pdf,image/jpeg,image/png,application/xml,text/xml,.xml"
          onChange={event => { if (canUse()) onChange(event.currentTarget.files?.[0]) }} />
      </span>
      {file && <span className="min-w-0 break-all text-sm">{file.name}</span>}
    </div>
    {preview && file && !invalid ? <img src={preview} alt={file.name}
      className="max-h-72 max-w-full justify-self-start object-contain" /> : null}
  </>
}
