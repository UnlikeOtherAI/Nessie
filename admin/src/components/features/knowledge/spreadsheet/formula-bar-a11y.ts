export const FORMULA_BAR_TEXTAREA_SELECTOR = '.ic-formula-bar-editor-wrapper textarea'

type FormulaBarElement = {
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
}

type FormulaBarHost = {
  querySelectorAll: (selector: string) => Iterable<FormulaBarElement>
}

/**
 * IronCalc 0.8.3 renders its formula bar `<textarea>` without an accessible
 * name (`aria-label` is absent and `placeholder` is empty). Attach our
 * localized label from outside the widget and re-apply if IronCalc re-mounts
 * the formula bar subtree, without re-rendering `<IronCalc />` itself.
 */
export const syncFormulaBarAccessibility = (host: FormulaBarHost, label: string): (() => void) => {
  const apply = () => {
    for (const textarea of host.querySelectorAll(FORMULA_BAR_TEXTAREA_SELECTOR)) {
      if (textarea.getAttribute('aria-label') !== label) {
        textarea.setAttribute('aria-label', label)
      }
    }
  }
  apply()
  if (typeof MutationObserver === 'undefined' || typeof Node === 'undefined' || !(host instanceof Node)) {
    return () => undefined
  }
  const observer = new MutationObserver(apply)
  observer.observe(host, { childList: true, subtree: true })
  return () => observer.disconnect()
}
