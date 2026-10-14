import type { KnowledgePageRecord, SavePageInput } from '../../../facades/knowledge/hooks'

/** Keep an acknowledged creation until its publication succeeds or its editor is replaced. */
export const createRecoverablePageSave = () => {
  let saved: { editor: object; page: KnowledgePageRecord; signature: string } | undefined
  return async (input: {
    editor: object
    values: SavePageInput
    publish: boolean
    create: (values: SavePageInput) => Promise<KnowledgePageRecord>
    update: (values: SavePageInput & { pageId: string }) => Promise<KnowledgePageRecord>
    publishPage: (pageId: string) => Promise<unknown>
  }): Promise<KnowledgePageRecord> => {
    const signature = JSON.stringify(input.values)
    if (saved?.editor !== input.editor) saved = undefined
    if (!saved) {
      const page = await input.create(input.values)
      saved = { editor: input.editor, page, signature }
    } else if (saved.signature !== signature) {
      const page = await input.update({ ...input.values, pageId: saved.page.id })
      saved = { editor: input.editor, page, signature }
    }
    if (input.publish) await input.publishPage(saved.page.id)
    return saved.page
  }
}
