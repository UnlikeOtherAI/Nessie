import { useNavigationLayout } from '../../../navigation/mobile-shell'

/**
 * The visual designer needs a wide screen, so it exists on the two-column
 * layout only (docs/standards/workflow-designer.md → "Where the designer
 * is"). Every doorway to it — New workflow, Open in designer, a chat card's
 * Open in Admin — reads this one answer and shows nothing on a phone, and the
 * designer's own address says why instead of drawing the canvas.
 */
export const useWorkflowDesignerAvailable = (): boolean => useNavigationLayout() === 'split'
