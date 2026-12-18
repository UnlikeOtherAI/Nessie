import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { Select } from '../../../shared/FormControls'
import { DEEP_TEST_SCENES, type DeepTestScene } from './useDeepTestPreview'

type DeepTestPreviewNoticeProps = {
  /** Jumps the preview to another state. Offered on DeepTest's own page only. */
  onScene?: (scene: DeepTestScene) => void
  scene?: DeepTestScene
}

/**
 * Said at the top of every DeepTest page while it runs on example data, so
 * nobody takes a press here for a checked identity or a signed agreement. On
 * DeepTest's own page it also lets the reader look at each state a person can
 * be in without walking there.
 */
export const DeepTestPreviewNotice = ({ onScene, scene }: DeepTestPreviewNoticeProps) => {
  const { t } = useTranslation('deepTest')
  return (
    // A native select is as wide as its longest option. The list may shrink (`min-w-0`) and the select
    // stops at the list's width (`max-w-full`: a compact control's own width is `auto`, and that rule
    // outranks a width utility), or it pushes the notice and the page under it past a phone's screen.
    <Notice className="min-w-0" data-testid="deep-test-preview-notice" tone="info">
      <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="min-w-0 flex-1 basis-64">{t('preview.notice')}</span>
        {onScene && scene ? (
          <label className="flex min-w-0 max-w-full items-center gap-2">
            <span className="shrink-0">{t('preview.show')}</span>
            <span className="min-w-0 flex-1">
              <Select className="max-w-full" data-testid="deep-test-preview-scene" onChange={(event) => {
                const next = DEEP_TEST_SCENES.find((item) => item === event.target.value)
                if (next) onScene(next)
              }} size="compact" value={scene}>
                {DEEP_TEST_SCENES.map((item) => <option key={item} value={item}>{t(`preview.scenes.${item}`)}</option>)}
              </Select>
            </span>
          </label>
        ) : null}
      </span>
    </Notice>
  )
}
