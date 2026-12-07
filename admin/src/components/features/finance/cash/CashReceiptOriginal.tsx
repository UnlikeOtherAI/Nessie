import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../../shared/FormControls'

export function CashReceiptOriginal({ file, invalid, canUse, onChange }: {
  file?: File; invalid: boolean; canUse: () => boolean; onChange: (file?: File) => void
}) {
  const { t } = useTranslation('finance')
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
          if (!photo || !original.current) return
          // FileList is live. Clearing the camera input must not clear the visible required field.
          const selection = new DataTransfer()
          selection.items.add(photo)
          original.current.files = selection.files
          onChange(photo)
          event.currentTarget.value = ''
        }} />
    </div>
    <Input type="file" ref={original} accept="application/pdf,image/jpeg,image/png,application/xml,text/xml,.xml" required={!file}
      onChange={event => onChange(event.currentTarget.files?.[0])} />
    {preview && file && !invalid ? <img src={preview} alt={file.name}
      className="max-h-72 max-w-full justify-self-start object-contain" /> : null}
  </>
}
