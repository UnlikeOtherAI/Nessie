import { useTranslation } from 'react-i18next'
import { Sheet } from '../../../overlays/Sheet'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SidebarMenu, nothingFolds } from '../../../shared/sidebar-menu'
import { WireframeFileBranch } from './WireframeFileBranch'

export const WireframeFiles = ({ packageId, spaceId, compact, open, onClose }: {
  packageId: string; spaceId: string; compact: boolean; open: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const menu = <div className="flex h-full min-h-0 flex-col bg-[color:var(--main)]">
    {compact ? <ScreenHeader role="panel" flowOwnsBack title={t('wireframe.files')}
      onBack={onClose} backLabel={t('wireframe.back')} /> : null}
    <div className="min-h-0 flex-1">
      <WireframeFileBranch params={{ packageId, spaceId, onSelect: compact ? onClose : undefined }}>
        {items => <SidebarMenu expansion={nothingFolds} model={{ id: 'documents', frame: 'pane',
          label: t('wireframe.files'), groups: [{ id: 'wireframe-files', items }] }} />}
      </WireframeFileBranch>
    </div>
  </div>
  return compact ? <Sheet side="left" size="sm" open={open} onClose={onClose} title={t('wireframe.files')}>
    {menu}
  </Sheet> : <div className="h-full w-60 shrink-0 border-r border-[color:var(--sep)]" data-testid="wireframe-files">{menu}</div>
}
