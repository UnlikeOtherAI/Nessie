import { TableKit } from '@tiptap/extension-table'

/** The same table schema and bounded scroll wrapper while reading and editing stored HTML. */
export const knowledgeTableKit = TableKit.configure({ table: { renderWrapper: true } })
