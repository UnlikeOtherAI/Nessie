import { useRef, useState } from 'react'
import type { AppDetailRecord } from '@nessie/schemas'

import { useAddAppForm } from './useAddAppForm'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormActions, FormError } from '../../shared/FormActions'
import { appText } from '../../../i18n/apps'

type CustomAppDialogProps = {
  onAdded: (app: AppDetailRecord) => void
  onClose: () => void
  open: boolean
}

/** Discovers a remote app's requirements before its connection is confirmed. */
export const CustomAppDialog = ({ onAdded, onClose, open }: CustomAppDialogProps) => {
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const { addCustomApp, close, edit, submit, errors } = useAddAppForm(onAdded, () => {
    setName('')
    setAddress('')
    onClose()
  })

  /**
   * Opens on the first field rather than on the shell's close cross, which
   * precedes the form in the DOM. Each of these dialogs pinned focus before
   * its form moved to `FormField`; the ref was dropped because the field no
   * longer had a fixed id to target, so the dialog began opening on Close and
   * a person had to tab out of it to start typing.
   */
  const initialFieldRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      initialFocusRef={initialFieldRef}
      description={appText('custom.description')}
      dismissDisabled={addCustomApp.isPending}
      onClose={close}
      open={open}
      title={appText('custom.addApp')}
    >
      <form className="grid gap-4" noValidate onSubmit={event => { event.preventDefault(); void submit(address, name) }}>
        <FormField error={errors.fieldErrors.url} label={appText('custom.address')}>
          <Input
            autoComplete="url"
            onChange={(event) => { edit('url'); setAddress(event.target.value) }}
            placeholder="https://example.com/mcp"
            type="url"
            value={address}
            ref={initialFieldRef}
          />
        </FormField>
        <FormField
          error={errors.fieldErrors.name}
          label={<>{appText('custom.name')} <span className="normal-case font-normal text-[color:var(--tx3)]">({appText('custom.optional')})</span></>}
        >
          <Input
            autoComplete="off"
            onChange={(event) => { edit('name'); setName(event.target.value) }}
            placeholder={appText('custom.namePlaceholder')}
            value={name}
          />
        </FormField>
        <FormError>{errors.formError}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={addCustomApp.isPending} onClick={close} type="button">
            {appText('connect.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={addCustomApp.isPending} type="submit">
            {addCustomApp.isPending ? appText('custom.adding') : appText('custom.addApp')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
