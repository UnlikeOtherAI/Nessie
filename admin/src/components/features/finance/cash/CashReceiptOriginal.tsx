import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormFieldControl } from '../../../shared/FormField'

type Camera = { open: () => void; photo?: File; clear: () => void }
const ReceiptCameraContext = createContext<Camera | null>(null)

// A camera trip retires the Finance read and removes the form. Keep only the picker
// with the current route until the newly admitted form can receive the photo.
export function ReceiptCamera({ active, children }: { active: boolean; children: ReactNode }) {
  return active ? <CameraPicker>{children}</CameraPicker> : children
}

function CameraPicker({ children }: { children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<File>()
  const camera = { open: () => input.current?.click(), photo, clear: () => setPhoto(undefined) }
  return <ReceiptCameraContext.Provider value={camera}>
    <input type="file" ref={input} hidden accept="image/jpeg,image/png" capture="environment"
      onChange={event => {
        const selected = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (selected) setPhoto(selected)
      }} />
    {children}
  </ReceiptCameraContext.Provider>
}

export function CashReceiptOriginal({ file, invalid, canUse, onChange }: {
  file?: File; invalid: boolean; canUse: () => boolean; onChange: (file?: File) => void
}) {
  const { t } = useTranslation('finance')
  const field = useFormFieldControl()
  const original = useRef<HTMLInputElement>(null)
  const camera = useContext(ReceiptCameraContext)
  useEffect(() => {
    if (!camera?.photo || !original.current || !canUse()) return
    const selection = new DataTransfer()
    selection.items.add(camera.photo)
    original.current.files = selection.files
    onChange(camera.photo)
    camera.clear()
  }, [camera, canUse, onChange])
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
    {camera && <div className="hidden [@media(any-pointer:coarse)]:block">
      <button type="button" className="admin-button admin-button-secondary min-h-11"
        disabled={!canUse()} onClick={() => { if (canUse()) camera.open() }}>
        {t('cash.photographReceipt')}
      </button>
    </div>}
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
