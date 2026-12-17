/** Use only provider model identifiers. Display titles and agent prompts carry no authority. */
export function isFableModel(model: string | null | undefined) {
  const id = model?.toLowerCase().split('/').at(-1)?.split(':').at(-1)
  const name = id?.startsWith('anthropic.') ? id.slice('anthropic.'.length) : id
  return name === 'fable' || name === 'claude-fable'
    || name?.startsWith('claude-fable-') === true || name?.startsWith('fable-') === true
}
