import type { ScreenBarIcon } from '@nessie/screen-bar'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ResponsivePageHeader, type PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { pageHeaderRenderProps } from '../../../shared/screen-bar-actions'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { tableImportFromDocumentPath } from '../../tables/transfer/import-address'
import { useTablesEnabled } from '../../tables/useTablesEnabled'

export type SpreadsheetActionId =
  | 'export'
  | 'filter'
  | 'find'
  | 'format-bar'
  | 'fullscreen'
  | 'history'
  | 'save-version'
  | 'sort'

type Action = {
  icon: ScreenBarIcon
  id: SpreadsheetActionId
  label: string
  /** Anchors the popover this action opens. */
  ref?: RefObject<HTMLButtonElement | null>
  title: string
  /** Drawn pressed while its surface is open. */
  pressed?: boolean
  /** Hidden rather than disabled when the viewer cannot write. */
  writeOnly?: boolean
}

type SpreadsheetActionBarProps = {
  canWrite: boolean
  filterButtonRef?: RefObject<HTMLButtonElement | null>
  filterOpen?: boolean
  findButtonRef?: RefObject<HTMLButtonElement | null>
  findOpen?: boolean
  formatBarVisible?: boolean
  fullscreen?: boolean
  onSelect: (id: SpreadsheetActionId) => void
  /** The spreadsheet's page: with Tables on, More offers Make a table from this. */
  pageId?: string
  /** Only drawn on the phone layout, where IronCalc's toolbar costs grid height. */
  showFormatToggle?: boolean
}

export const SpreadsheetActionBar = ({
  canWrite,
  filterButtonRef,
  filterOpen = false,
  findButtonRef,
  findOpen = false,
  formatBarVisible = true,
  fullscreen = false,
  onSelect,
  pageId,
  showFormatToggle = false,
}: SpreadsheetActionBarProps) => {
  const { t } = useTranslation('spreadsheet')
  const { t: tables } = useTranslation('tablesTransfer')
  const tablesEnabled = useTablesEnabled()
  const navigate = useOpenRoute()
  const actions: Action[] = [
    { icon: 'arrowDownAZ', id: 'sort', label: t('sort'), title: t('sortRange'), writeOnly: true },
    {
      icon: 'filter',
      id: 'filter',
      label: t('filter'),
      pressed: filterOpen,
      ref: filterButtonRef,
      title: t('filterRowsByColumn'),
      writeOnly: true,
    },
    {
      icon: 'search',
      id: 'find',
      label: t('findReplace'),
      pressed: findOpen,
      ref: findButtonRef,
      title: t('findReplaceShortcut'),
    },
    {
      icon: 'bookmark',
      id: 'save-version',
      label: t('saveVersion'),
      title: t('saveNamedVersion'),
      writeOnly: true,
    },
    {
      icon: 'history',
      id: 'history',
      label: t('history'),
      title: canWrite ? t('versionsAndRestore') : t('versionHistory'),
    },
    { icon: 'download', id: 'export', label: t('export'), title: t('downloadAsXlsxOrCsv') },
    ...(showFormatToggle
      ? [{
          icon: 'sliders' as const,
          id: 'format-bar' as const,
          label: formatBarVisible ? t('hideFormat') : t('format'),
          pressed: formatBarVisible,
          title: t('toggleFormattingToolbar'),
        }]
      : []),
    {
      icon: 'expand',
      id: 'fullscreen',
      label: fullscreen ? t('exitFullscreen') : t('fullscreen'),
      pressed: fullscreen,
      title: fullscreen ? t('exitFullscreen') : t('fillWindowWithGrid'),
    },
  ]

  const controls: PageHeaderAction[] = actions
    .filter((action) => canWrite || !action.writeOnly)
    .map((action) => ({
      id: action.id,
      icon: action.icon,
      label: action.label,
      title: action.title,
      buttonRef: action.ref,
      compact: action.id !== 'fullscreen' && action.id !== 'save-version',
      collapse: action.ref ? 'never' : 'auto',
      priority: action.id === 'fullscreen' || action.id === 'save-version' ? 10 : 1,
      pressed: action.pressed,
      onSelect: () => onSelect(action.id),
    }))
  // The import's second step, with this spreadsheet as the source; it sits in More.
  if (tablesEnabled && pageId) {
    controls.push({ compact: true, icon: 'columns', id: 'make-table', label: tables('documents.makeTable'),
      onSelect: () => navigate(tableImportFromDocumentPath(pageId)), priority: 0,
      title: tables('documents.makeTable') })
  }

  return <ResponsivePageHeader actionBar actionBarLabel={t('spreadsheetActions')}
    {...pageHeaderRenderProps(controls, navigate)} title="" />
}
