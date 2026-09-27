import { useTranslation } from 'react-i18next'
import { useSetToolRegistryStatus } from '../../../facades/tool-grants/hooks'
import type { McpToolRegistryRecord } from '../../../facades/tool-grants/hooks'
import { FormError } from '../../shared/FormActions'

/**
 * Owner review verdict on one discovered MCP tool.
 *
 * A connector installed at a shared scope projects its tools at
 * `pending_review`, and the worker only exposes `active` ones — so until
 * somebody approves here, the connector is installed but inert. Built-in tools
 * and first-party integration bundles are managed elsewhere and render
 * nothing.
 */

type ToolReviewActionsProps = {
  tool: McpToolRegistryRecord
}

export const ToolReviewActions = ({ tool }: ToolReviewActionsProps) => {
  const { t } = useTranslation('workflowTools')
  const setStatus = useSetToolRegistryStatus()

  if (tool.builtin || tool.mcpInstanceId === null) return null
  // First-party products own their projections; the API
  // refuses these ids, so offering the buttons would only produce a 409.
  if (tool.managedProductSlug !== null) return null

  const apply = (status: 'active' | 'disabled') => {
    setStatus.mutate({ status, toolRegistryEntryIds: [tool.id] })
  }

  return (
    <section className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('review.title')}</h3>
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
            {tool.status === 'pending_review'
              ? t('review.pending')
              : tool.status === 'active'
                ? t('review.approved')
                : t('review.disabled')}
          </p>
        </div>
        <div className="flex flex-shrink-0 gap-2">
          <button
            className="admin-button-primary"
            disabled={setStatus.isPending || tool.status === 'active'}
            onClick={() => apply('active')}
            type="button"
          >
            {t('review.approve')}
          </button>
          <button
            className="admin-button"
            disabled={setStatus.isPending || tool.status === 'disabled'}
            onClick={() => apply('disabled')}
            type="button"
          >
            {t('review.disable')}
          </button>
        </div>
      </div>
      <FormError className="mt-2">
        {setStatus.isError ? t('review.error') : undefined}
      </FormError>
    </section>
  )
}
