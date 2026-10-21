import postcss from 'postcss'

// Presentation cannot fetch resources. The same value grammar applies to inline
// declarations and embedded stylesheets; selectors live only in the mail iframe.
const COLOR = /^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i
const LENGTH = /^(?:auto|none|0|\d{1,5}(?:\.\d+)?(?:px|pt|em|rem|%))$/
const SPACE_VALUE = String.raw`(?:auto|0|\d{1,3}(?:\.\d+)?(?:px|pt|em|rem|%))`
const SPACING = new RegExp(`^${SPACE_VALUE}(?:\\s+${SPACE_VALUE}){0,3}$`)
const BORDER = /^(?:0|none|\d{1,2}(?:px|pt)\s+(?:solid|dashed|dotted)\s+(?:#[\da-f]{3,8}|[a-z]+))$/i

export const EMAIL_PRESENTATION_STYLES: Record<string, RegExp[]> = {
  color: [COLOR], background: [COLOR], 'background-color': [COLOR],
  'font-family': [/^[\w\s,'"-]+$/],
  'font-size': [/^\d{1,2}(?:\.\d+)?(?:px|pt)$/, /^[1-3](?:\.\d+)?(?:em|rem)$/],
  'font-weight': [/^(?:normal|bold|[1-9]00)$/], 'font-style': [/^(?:normal|italic|oblique)$/],
  'text-align': [/^(?:left|right|center|justify|start|end)$/],
  'text-decoration': [/^(?:none|underline|line-through)$/],
  'line-height': [/^(?:normal|[1-3](?:\.\d+)?|\d{1,2}(?:\.\d+)?(?:px|pt))$/],
  padding: [SPACING], margin: [SPACING],
  'vertical-align': [/^(?:top|middle|bottom|baseline)$/],
  'border-collapse': [/^(?:collapse|separate)$/], 'border-spacing': [SPACING],
  display: [/^(?:none|block|inline|inline-block|table|table-row|table-cell)$/],
  'box-sizing': [/^(?:border-box|content-box)$/],
  'white-space': [/^(?:normal|nowrap|pre|pre-wrap|pre-line)$/],
  'word-break': [/^(?:normal|break-all|break-word)$/],
  'overflow-wrap': [/^(?:normal|break-word|anywhere)$/],
  'letter-spacing': [LENGTH],
  border: [BORDER], 'border-radius': [SPACING],
}
for (const side of ['top', 'bottom', 'left', 'right']) {
  EMAIL_PRESENTATION_STYLES[`padding-${side}`] = [SPACING]
  EMAIL_PRESENTATION_STYLES[`margin-${side}`] = [SPACING]
  EMAIL_PRESENTATION_STYLES[`border-${side}`] = [BORDER]
}
for (const property of ['width', 'height', 'min-width', 'max-width', 'min-height', 'max-height']) {
  EMAIL_PRESENTATION_STYLES[property] = [LENGTH]
}

export const sanitizeEmailStylesheet = (input: string): string => {
  if (input.length > 100_000 || input.includes('<') || input.includes('\\')) return ''
  try {
    const root = postcss.parse(input)
    root.walkComments((comment) => { comment.remove() })
    root.walkAtRules((rule) => {
      if (rule.name !== 'media' || !/^[\w\s:().%+-]+$/.test(rule.params)) rule.remove()
    })
    root.walkRules((rule) => {
      if (rule.selector.length > 1_000 || /[<@]/.test(rule.selector)) rule.remove()
    })
    root.walkDecls((declaration) => {
      const patterns = EMAIL_PRESENTATION_STYLES[declaration.prop.toLowerCase()]
      if (!patterns?.some((pattern) => pattern.test(declaration.value))) {
        declaration.remove()
      }
    })
    return root.toString()
  } catch { return '' }
}
