import type { KnowledgePageRecord, SavePageInput } from '../../../facades/knowledge/hooks'

/** Retain each logical editor's acknowledged creation for an explicit retry. */
export const createRecoverablePageSave = <Page extends { id: string } = KnowledgePageRecord>() => {
  const saves = new WeakMap<object, { page: Page; signature: string }>()
  return async (input: {
    editor: object
    values: SavePageInput
    publish: boolean
    create: (values: SavePageInput) => Promise<Page>
    update: (values: SavePageInput & { pageId: string }, previous: Page) => Promise<Page>
    publishPage?: (pageId: string) => Promise<unknown>
  }): Promise<Page> => {
    const signature = JSON.stringify(input.values)
    let saved = saves.get(input.editor)
    if (!saved) {
      const page = await input.create(input.values)
      saved = { page, signature }
      saves.set(input.editor, saved)
    } else if (saved.signature !== signature) {
      const page = await input.update({ ...input.values, pageId: saved.page.id }, saved.page)
      saved = { page, signature }
      saves.set(input.editor, saved)
    }
    if (input.publish) {
      if (!input.publishPage) throw new Error('Publication requires its owning provider')
      await input.publishPage(saved.page.id)
    }
    return saved.page
  }
}
