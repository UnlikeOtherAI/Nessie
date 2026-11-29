import type { ScreenBar, ScreenBarItem, ScreenBarMenuEntry } from '@nessie/screen-bar'
import { openExternalUrl } from '../../lib/open-external-url'
import { appDocumentPath } from '../../lib/team-path'
import type { PublishedBar } from '../../navigation/screen-bar'
import type { PageHeaderAction, PageHeaderMenuItem } from './page-header-action-types'

const externalHref = (href: string, target?: string): boolean =>
  target === '_blank' || !href.startsWith('/') || href.startsWith('//')

const toMenuEntry = (item: PageHeaderMenuItem): ScreenBarMenuEntry => {
  if ('kind' in item) return item
  return {
    kind: 'item', id: item.id, label: item.label, icon: item.icon ?? null,
    checked: item.checked ?? null, checkbox: item.checkbox ?? false, disabled: item.disabled ?? false,
    detail: item.detail ?? null, href: 'href' in item ? item.href : null,
    external: 'href' in item ? externalHref(item.href, item.target) : false,
  }
}

const submitForm = (formId: string | undefined): void => {
  if (!formId) return
  const form = document.getElementById(formId)
  if (form instanceof HTMLFormElement) form.requestSubmit()
}

type Navigate = (href: string) => void
const followLink = (href: string, target: string | undefined, navigate: Navigate): void => {
  if (!externalHref(href, target)) { navigate(href); return }
  void openExternalUrl(href).then((dispatch) => {
    if (dispatch === 'browser') window.open(appDocumentPath(href), target ?? '_self', 'noopener')
  })
}

const performFor = (action: PageHeaderAction, navigate: Navigate): ((itemId?: string) => void) => {
  if (action.kind === 'custom') return () => undefined
  if (action.kind === 'menu') {
    return (itemId?: string) => {
      const item = action.items.find((candidate) => candidate.id === itemId)
      if (!item || 'kind' in item || item.disabled) return
      if ('href' in item) followLink(item.href, item.target, navigate)
      else item.onSelect()
    }
  }
  if (action.kind === 'link') return () => followLink(action.href, action.target, navigate)
  if (action.kind === 'toggle') return () => action.onChange(!action.checked)
  return () => { if (action.submit) submitForm(action.form); else action.onSelect() }
}

const toItem = (action: Exclude<PageHeaderAction, { kind: 'custom' }>): ScreenBarItem => {
  const base = {
    id: action.id, label: action.label, accessibilityLabel: action.title ?? null,
    icon: action.icon ?? null,
    priority: action.priority, collapse: action.collapse ?? 'auto', primary: action.primary ?? false,
    disabled: action.disabled ?? false, selected: action.selected ?? action.pressed ?? false,
    tone: action.tone ?? null, badge: action.badge ?? null,
  }
  switch (action.kind) {
    case 'menu': return { ...base, kind: 'menu', entries: action.items.map(toMenuEntry) }
    case 'link': return { ...base, kind: 'link', href: action.href, external: externalHref(action.href, action.target) }
    case 'toggle': return { ...base, kind: 'toggle', checked: action.checked }
    default: return { ...base, kind: 'button', submit: action.submit ?? false }
  }
}

export type PublishedBarProps = {
  title: string
  subtitle?: string | null
  leading: ScreenBar['leading']
  actions?: PageHeaderAction[]
  onBack: (() => void) | null
  navigate: Navigate
}
export type { PublishedShellItems } from '../../navigation/screen-bar'
import type { PublishedShellItems } from '../../navigation/screen-bar'

/** Convert once: only descriptor data crosses the wire, closures stay here. */
export const toPublishedBar = (
  props: PublishedBarProps,
  shell: PublishedShellItems = { items: [], handlers: {} },
): PublishedBar => {
  const actions = (props.actions ?? []).filter(
    (action): action is Exclude<PageHeaderAction, { kind: 'custom' }> => action.kind !== 'custom',
  )
  return {
    bar: { title: props.title, subtitle: props.subtitle ?? null, leading: props.leading,
      items: [...actions.filter((action) => !action.trailing).map(toItem),
        ...shell.items, ...actions.filter((action) => action.trailing).map(toItem)] },
    onBack: props.onBack,
    handlers: Object.fromEntries([
      ...Object.entries(shell.handlers), ...actions.map((action) => [action.id, performFor(action, props.navigate)]),
    ]),
  }
}

/** Web-only layout slots accompany the same descriptor; they never carry action closures. */
export const pageHeaderPresentation = (actions: PageHeaderAction[] = []) => ({
  customActions: actions.filter((action): action is Extract<PageHeaderAction, { kind: 'custom' }> => action.kind === 'custom'),
  presentation: Object.fromEntries(actions.map((action, order) => [action.id, {
    buttonRef: action.buttonRef, dialogPopup: action.dialogPopup, compact: action.compact,
    trailing: action.trailing, fixedWidth: action.fixedWidth,
    menuStyle: action.kind === 'menu' ? action.menuStyle : undefined, order,
  }])),
})

export const pageHeaderRenderProps = (actions: PageHeaderAction[] = [], navigate: Navigate) => {
  const published = toPublishedBar({ title: '', leading: null, onBack: null, actions, navigate })
  return { items: published.bar.items, handlers: published.handlers, ...pageHeaderPresentation(actions) }
}
