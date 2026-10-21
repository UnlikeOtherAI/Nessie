import { useShellEnvironment } from '../../providers/ShellEnvironmentProvider'
import { AlertsBell } from './AlertsBell'
import { TopBarSearch } from './TopBarSearch'
import { RecentChannelsControl } from './topbar-navigation'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { UserMenuTrigger } from './UserMenuTrigger'
import { useTranslation } from 'react-i18next'
import { ThemeLogo } from '../../components/primitives/ThemeLogo'
import { useTheme } from '../../providers/ThemeProvider'

const iconProps = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  viewBox: '0 0 24 24',
  height: 18,
  width: 18,
} as const

const ChevronLeft = () => (
  <svg {...iconProps}>
    <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const ChevronRight = () => (
  <svg {...iconProps}>
    <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

type TopBarProps = {
  hideSearch?: boolean
  onLogout: () => void
  showAccountMenu: boolean
}

// Slack-style global top bar. Rendered full-width above the rail and content. On
// the desktop (Tauri) app it doubles as the window title bar, with dedicated
// drag regions around the interactive search field and buttons.
export const TopBar = ({ hideSearch = false, onLogout, showAccountMenu }: TopBarProps) => {
  const { t } = useTranslation('shell')
  const { brand } = useTheme()
  const { desktopPlatform } = useShellEnvironment()
  const desktop = desktopPlatform !== null
  // History controls read the one ledger the phone Back uses; they walk it
  // across sections, which Back never does, and close an open owner first.
  const history = usePhoneNavigation()?.history
  const canBack = history?.canBack ?? false
  const canForward = history?.canForward ?? false
  const goBack = () => history?.goBack()
  const goForward = () => history?.goForward()

  return (
    <header
      className={['admin-topbar', desktop ? 'admin-topbar--desktop' : ''].filter(Boolean).join(' ')}
    >
      {desktopPlatform === 'macos' ? (
        <div
          aria-hidden="true"
          className="admin-topbar-drag-zone admin-topbar-drag-zone--traffic"
          data-tauri-drag-region
        />
      ) : null}

      {brand?.logos?.organization ? <ThemeLogo theme={brand} /> : null}
      <div className="hidden items-center gap-1 md:flex">
        <button
          aria-label={t('history.back')}
          className="admin-topbar-btn"
          disabled={!canBack}
          onClick={goBack}
          title={t('history.back')}
          type="button"
        >
          <ChevronLeft />
        </button>
        <button
          aria-label={t('history.forward')}
          className="admin-topbar-btn"
          disabled={!canForward}
          onClick={goForward}
          title={t('history.forward')}
          type="button"
        >
          <ChevronRight />
        </button>
        <RecentChannelsControl />
      </div>

      {desktop ? (
        <div aria-hidden="true" className="admin-topbar-drag-zone" data-tauri-drag-region />
      ) : null}

      {hideSearch ? <div className="admin-topbar-spacer" /> : <TopBarSearch />}

      {desktop ? (
        <div aria-hidden="true" className="admin-topbar-drag-zone" data-tauri-drag-region />
      ) : null}

      <div className="flex items-center gap-6">
        <AlertsBell />
        {showAccountMenu ? <UserMenuTrigger onLogout={onLogout} placement="topbar" /> : null}
      </div>
    </header>
  )
}
