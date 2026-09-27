// Presentation only. Durable reasoning and linked ToolCall inputs remain intact.
// Never interpret intent: these are JSON/code delimiters and legacy tool IDs.
export const readableThinking = (content: string): string => {
  const prose = content.replace(/```[\s\S]*?(?:```|$)/g, '')
  let result = ''
  let depth = 0
  let quoted = false
  let escaped = false
  for (let at = 0; at < prose.length; at += 1) {
    const char = prose[at]!
    if (depth === 0) {
      if ((char === '{' || char === '[') && /^\s*(?:["{\[\]}\d-]|true\b|false\b|null\b|$)/.test(prose.slice(at + 1))) {
        depth = 1
      } else result += char
      continue
    }
    if (escaped) { escaped = false; continue }
    if (quoted && char === '\\') { escaped = true; continue }
    if (char === '"') { quoted = !quoted; continue }
    if (quoted) continue
    if (char === '{' || char === '[') depth += 1
    if (char === '}' || char === ']') depth -= 1
  }
  return result.trim()
}

export const readableToolProgress = (content: string): string => {
  // Older chunks contain `tool_id: {arguments}`. Only expose the action name.
  const legacy = /^([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?::|\s|$)/.exec(content)
  if (legacy?.[1] === 'executor_mcp_call') return 'Working with a connected app.'
  if (legacy) return `Using ${legacy[1]!.replaceAll('_', ' ')}.`
  return readableThinking(content)
}
