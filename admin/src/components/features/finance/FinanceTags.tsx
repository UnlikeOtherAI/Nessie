import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { MockFields } from './MockFields'
import { MockNodes } from './MockNodes'
import { findFinanceTaskControl } from './finance-task-content'
import { mockText, type MockNode, type MockRuntime } from './mock-types'

/** The tag list owns its short creation task; the existing command owns the committed tag. */
export const FinanceTags = ({ nodes, runtime }: { nodes: MockNode[]; runtime: MockRuntime }) => {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [draft, setDraft] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const open = draft !== undefined
  const field = findFinanceTaskControl(nodes, 'input_1508')
  const save = findFinanceTaskControl(nodes, 'button_1509')
  useLayoutEffect(() => {
    const background = root.current?.closest<HTMLElement>('[data-finance-screen]')
    if (!open || !background) return
    const wasInert = background.inert
    // Restore before Dialog's passive focus cleanup; Dialog captures its opener before the passive inert setup.
    return () => { background.inert = wasInert }
  }, [open])
  useEffect(() => {
    const background = root.current?.closest<HTMLElement>('[data-finance-screen]')
    if (open && background) background.inert = true
  }, [open])
  const list = (items: MockNode[]): MockNode[] => items.flatMap(node =>
    node.id === 'button_1509' ? [] : node.id === 'input_1508'
      ? [{ id: 'finance-create-tag', component: 'button', props: { labelKey: 'tags.create', variant: 'primary' } }]
      : [{ ...node, ...node.children ? { children: list(node.children) } : {} }])
  const close = () => { setDraft(undefined); setInvalid(false) }
  const formId = `finance-${runtime.fieldIdPrefix ?? ''}tag-create`
  return <>
    <div ref={root} className="grid min-w-0 gap-3"><MockNodes nodes={list(nodes)} runtime={{ ...runtime,
      act: (actions, id) => {
        if (id !== 'finance-create-tag') { runtime.act(actions, id); return }
        setDraft(runtime.fields.input_1508 ?? mockText(field?.props?.value)); setInvalid(false)
      } }} /></div>
    {open && field && save ? <Dialog open size="md" title={t('tags.create')} onClose={close}
      footer={<FormActions wrap>
        <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={close}>
          {common('cancel')}</button>
        <button type="submit" form={formId} className="admin-button admin-button-primary min-h-11">
          {t('tags.save')}</button>
      </FormActions>}>
      <form id={formId} onSubmit={event => {
        event.preventDefault()
        if (!draft?.trim()) { setInvalid(true); return }
        runtime.field(field.id, draft)
        runtime.act(save.interaction ?? [], save.id)
        close()
      }}>
        <MockFields node={field} props={{ ...field.props, labelKey: 'tags.create' }} runtime={{ ...runtime,
          fieldIdPrefix: `${runtime.fieldIdPrefix ?? ''}tag-create-`, fields: { [field.id]: draft },
          fieldErrors: invalid ? { [field.id]: 'validation.settingsRequired' } : {},
          field: (_id, value) => { setDraft(value); setInvalid(false) } }} />
      </form>
    </Dialog> : null}
  </>
}
