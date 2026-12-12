import { ORGANIZATION_THEME_STYLE_ID } from './theme-storage'

/** Keep one palette rule for the current organisation at the document root. */
export const writeOrganizationStyle = (css: string | null): void => {
  if (typeof document === 'undefined') return
  const existing = document.getElementById(ORGANIZATION_THEME_STYLE_ID)
  if (existing && existing.textContent === css) return
  if (css === null) {
    existing?.remove()
    return
  }
  const style = existing ?? document.createElement('style')
  style.id = ORGANIZATION_THEME_STYLE_ID
  style.textContent = css
  if (!existing) document.head.appendChild(style)
}
