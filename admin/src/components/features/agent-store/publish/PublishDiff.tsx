import { LineDiffView } from '../../../shared/LineDiffView'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { diffChanged, lineDiff } from '../../../shared/line-diff'

/**
 * What the preparation changed: the original beside the text that will be
 * published, line by line. Only the publisher ever sees the original.
 */
export const PublishDiff = ({ prepared, source }: { prepared: string; source: string }) => {
  const { t } = useTranslation('agentStore')
  const lines = useMemo(() => lineDiff(source, prepared), [source, prepared])

  return (
    <div className="grid gap-2" data-testid="publish-diff">
      <p className="text-xs text-[color:var(--tx3)]">{t('publish.onlyYou')}</p>
      {diffChanged(lines) ? (
        <LineDiffView lines={lines} tall />
      ) : (
        <p className="text-sm text-[color:var(--tx3)]" data-testid="publish-diff-unchanged">{t('publish.noChanges')}</p>
      )}
    </div>
  )
}
