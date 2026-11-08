import { cashCategoryFields } from './configuration-references'
import { appendFinanceContent, financeField, financeParagraph, financeRecordRow, mapFinanceScreen,
  type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { replaceFinanceRecords } from './finance-collections'
import { initialFinanceCategories, nextSettingsId, selectFinanceCategories, withFinanceSettings,
  type SettingsEditor } from './settings-model'
import type { MockScreen } from './mock-types'

const fields: Record<string, Record<string, string>> = {
  category_new: { input_3500: 'name', select_3501: 'kind', select_3502: 'parent' },
  category_edit: { input_1495: 'name', select_1496: 'kind', select_1497: 'parent' },
  category_travel: { input_3198: 'name', select_3199: 'kind', select_3200: 'parent' },
  category_income: { input_3206: 'name', select_3207: 'kind', select_3208: 'parent' },
  category_archive: { select_1503: 'replacementId' }, category_travel_archive: { select_3204: 'replacementId' },
  category_income_archive: { select_3212: 'replacementId' },
}
const defaultId = (screen: string) => screen.includes('travel') ? 'travel' : screen.includes('income')
  ? 'income' : 'office'
export const categoryEditor = (session: FinanceSession, screen: string): SettingsEditor => {
  const settings = session.records.settings
  const id = screen.startsWith('category_travel') ? 'travel' : screen.startsWith('category_income') ? 'income'
    : settings.selectedCategoryId ?? (screen === 'category_new'
    ? nextSettingsId('category', session.records.categories.map(item => item.id)) : defaultId(screen))
  if (settings.categoryEditor?.recordId === id) return settings.categoryEditor
  const category = session.records.categories.find(item => item.id === id)
  const values = { name: category?.name ?? 'Training', kind: category?.kind ?? 'Expense',
    parent: category?.parent ?? 'Expenses', replacementId: category?.replacementId ?? (category?.kind === 'Income'
      ? 'Other income' : 'Other expenses') }
  for (const [field, key] of Object.entries(fields[screen] ?? {})) {
    Object.assign(values, { [key]: financeField(session, screen, field, values[key as keyof typeof values]) })
  }
  return { recordId: id, values }
}
export const categoryFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const key = fields[screen]?.[id]
  if (!key) return undefined
  const editor = categoryEditor(session, screen)
  const values = { ...editor.values, [key]: value }
  if (key === 'kind') values.parent = value === 'Income' ? 'Income' : 'Expenses'
  return withFinanceSettings(session, { selectedCategoryId: editor.recordId,
    categoryEditor: { ...editor, values, error: undefined } })
}
export const categoryFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  if (!fields[screen]) return {}
  const editor = categoryEditor(session, screen)
  return Object.fromEntries(Object.entries(fields[screen]!).map(([id, key]) => [id, editor.values[key]!]))
}
export const reduceCategoryRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  if (screen === 'categories' && destination && fields[destination]) {
    const id = nodeId.startsWith('finance-category-open-') ? nodeId.slice('finance-category-open-'.length)
      : destination === 'category_new' ? nextSettingsId('category', session.records.categories.map(item => item.id))
        : defaultId(destination)
    session = withFinanceSettings(session, { selectedCategoryId: id, categoryEditor: undefined })
    const editor = categoryEditor(session, destination)
    session = withFinanceSettings(session, { categoryEditor: editor })
  }
  if (fields[screen]) {
    if (destination?.endsWith('_archive')) {
      const existing = session.records.categories.find(item => item.id === categoryEditor(session, screen).recordId)
      if (existing) session = withFinanceSettings(session, { categoryEditor: { recordId: existing.id, values: {
        name: existing.name, kind: existing.kind, parent: existing.parent,
        replacementId: existing.kind === 'Income' ? 'Other income' : 'Other expenses',
      } } })
    }
    const editor = categoryEditor(session, screen), v = editor.values
    const save = ['button_3503', 'button_1498', 'button_3201', 'button_3209'].includes(nodeId)
    const archive = ['button_1504', 'button_3205', 'button_3213'].includes(nodeId)
    if (save || archive) {
      const current = session.records.categories.find(item => item.id === editor.recordId)
      const replacement = selectFinanceCategories(session).find(item => item.name === v.replacementId
        && item.id !== editor.recordId && item.kind === v.kind)
      const valid = v.name?.trim() && ['Expense', 'Income', 'Transfer fee'].includes(v.kind!)
        && ['Income', 'Expenses', 'None'].includes(v.parent!) && (!archive || replacement)
      if (!valid || current?.archived) {
        session = withFinanceSettings(session, { categoryEditor: { ...editor,
          error: 'settingsCategory' } }); destination = screen
      } else {
        const category = { id: editor.recordId, name: v.name!.trim(), kind: v.kind!, parent: v.parent!,
          archived: archive, ...archive ? { replacementId: replacement!.id } : {} }
        session = { ...session, records: { ...session.records, categories: current
          ? session.records.categories.map(item => item.id === current.id ? category : item)
          : [...session.records.categories, category] } }
        session = withFinanceSettings(session, { categoryEditor: undefined }); destination = 'categories'
      }
    } else if (destination === 'categories') session = withFinanceSettings(session, { categoryEditor: undefined })
  }
  return { session, destination }
}

export const projectCategoryRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const editor = fields[id] ? categoryEditor(session, id) : undefined
  const category = session.records.categories.find(item => item.id === editor?.recordId)
  let result = mapFinanceScreen(screen, node => {
    if (id === 'categories' && node.id === 'paragraph_2554') return null
    if (fields[id]?.[node.id] && editor) {
      const key = fields[id]![node.id]!, value = editor.values[key]!
      const options = key === 'parent' ? ['Expenses', 'Income', 'None'] : key === 'kind'
        ? ['Expense', 'Income', 'Transfer fee'] : key === 'replacementId'
          ? selectFinanceCategories(session).filter(item =>
            item.id !== editor.recordId && item.kind === editor.values.kind)
            .map(item => item.name) : node.props?.options
      return { ...node, props: { ...node.props, value, ...options ? { options } : {} } }
    }
    if (id.endsWith('_archive') && editor && node.component === 'paragraph' && !node.pane) return { ...node,
      props: { ...node.props, text: `${editor.values.name}: archive for new use. Existing classifications remain unchanged. `
        + `New suggestions use the selected replacement.` } }
    if (id.endsWith('_archive') && editor && node.component === 'heading') return { ...node,
      props: { ...node.props, text: `Archive ${editor.values.name}?` } }
    if (id.endsWith('_archive') && node.component === 'button' && String(node.props?.label).startsWith('Archive ')) {
      return { ...node, props: { ...node.props, label: `Archive ${editor?.values.name}` } }
    }
    if (category?.archived && node.component === 'button'
      && ['Save category', 'Archive category'].includes(String(node.props?.label))) {
      return null
    }
    if (node.component === 'select' && node.props?.label === 'Category' && !id.startsWith('category_') && cashCategoryFields[id] !== node.id) {
      return { ...node, props: { ...node.props, options: [...new Set([
        ...(node.props.options as string[]).filter(name => !initialFinanceCategories().some(item => item.name === name)
          && !session.records.categories.some(item => item.name === name && item.archived)),
        ...selectFinanceCategories(session).map(item => item.name),
      ])] } }
    }
    return node
  })
  if (id === 'categories') {
    result = replaceFinanceRecords(result, selectFinanceCategories(session).map(item =>
      financeRecordRow(`finance-category-open-${item.id}`, `${item.parent} → ${item.name}`, item.kind,
        'Edit', 'category_edit')))
    result = appendFinanceContent(result, session.records.categories.filter(item => item.archived)
      .map(item => financeParagraph(`finance-category-archived-${item.id}`, `${item.name} · Archived`)))
  }
  if (category?.archived && id.startsWith('category_')) result = appendFinanceContent(result,
    [financeParagraph('finance-category-archived',
      `${category.name} · Archived. Historical classifications retained.`)])
  return result
}
