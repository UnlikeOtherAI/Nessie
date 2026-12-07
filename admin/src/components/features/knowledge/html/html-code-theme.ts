import { HighlightStyle } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

// Every colour here is a token: `.html-code-editor` in styles.css maps the
// `--code-*` names onto the palette in use, so the editor follows the theme.
const control = {
  backgroundColor: 'var(--main)',
  backgroundImage: 'none',
  border: '1px solid var(--sep)',
  borderRadius: '8px',
  color: 'var(--tx)',
  font: 'inherit',
  fontSize: '12px',
  margin: '0',
  padding: '4px 8px',
}

export const htmlCodeTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--code-surface)',
    color: 'var(--tx)',
    fontSize: '12.5px',
    height: '100%',
  },
  // A finger needs larger text, and iOS zooms the page for anything under 16px.
  '@media (pointer: coarse)': { '&': { fontSize: '16px' } },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-family-mono)', lineHeight: '1.65', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--tx)', padding: '10px 0' },
  '.cm-line': { padding: '0 16px 0 6px' },
  '.cm-gutters': { backgroundColor: 'var(--code-surface)', border: 'none', color: 'var(--code-comment)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '3ch', padding: '0 10px 0 16px' },
  '.cm-activeLine': { backgroundColor: 'var(--code-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--code-line)', color: 'var(--tx)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--tx)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'var(--code-selection)',
  },
  '.cm-selectionMatch, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--code-match)',
    outline: 'none',
  },
  '.cm-searchMatch': { backgroundColor: 'var(--code-match)', outline: '1px solid var(--code-match-edge)' },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--code-match-edge)',
    outline: '1px solid var(--code-attribute)',
  },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--tx)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--sep)' },
  '.cm-panel.cm-search, .cm-panel.cm-gotoLine': {
    alignItems: 'center',
    display: 'flex',
    flexWrap: 'wrap',
    fontSize: '12px',
    gap: '6px',
    padding: '8px 36px 8px 12px',
  },
  '.cm-panel.cm-search br': { display: 'none' },
  '.cm-panel.cm-search label': {
    alignItems: 'center', color: 'var(--tx2)', display: 'inline-flex', fontSize: 'inherit', gap: '4px',
  },
  '.cm-panel.cm-search [name=close]': { color: 'var(--tx2)', fontSize: '18px', right: '10px', top: '6px' },
  '.cm-textfield': { ...control, minWidth: '10rem' },
  '.cm-textfield:focus': { borderColor: 'var(--accent)', outline: 'none' },
  '.cm-button': { ...control, cursor: 'pointer', padding: '4px 10px' },
  '.cm-button:hover': { borderColor: 'var(--border-strong)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--panel)',
    border: '1px solid var(--sep)',
    borderRadius: '8px',
    color: 'var(--tx)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-family-mono)', fontSize: '12px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 8px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--code-selection)',
    color: 'var(--tx)',
  },
})

export const htmlCodeHighlight = HighlightStyle.define([
  { tag: [tags.tagName, tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--code-tag)' },
  { tag: [tags.attributeName, tags.propertyName], color: 'var(--code-attribute)' },
  { tag: [tags.string, tags.attributeValue, tags.regexp, tags.character], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.color, tags.unit], color: 'var(--code-number)' },
  { tag: [tags.comment, tags.documentMeta, tags.processingInstruction], color: 'var(--code-comment)' },
  { tag: tags.comment, fontStyle: 'italic' },
  { tag: [tags.angleBracket, tags.bracket, tags.punctuation, tags.separator], color: 'var(--code-punctuation)' },
  { tag: [tags.className, tags.typeName, tags.function(tags.variableName)], color: 'var(--code-attribute)' },
  { tag: tags.invalid, color: 'var(--danger-text)' },
])
