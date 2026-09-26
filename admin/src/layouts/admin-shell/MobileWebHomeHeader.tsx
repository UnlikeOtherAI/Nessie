import { AlertsBell } from './AlertsBell'
import { UserMenuTrigger } from './UserMenuTrigger'
import { RecentChannelsControl } from './topbar-navigation'
import { TeamSwitcher } from './TeamSwitcher'

type MobileWebHomeHeaderProps = {
  onLogout: () => void
}

// The browser version of native phone home chrome. Its controls deliberately
// reuse the same team, recents, alerts, and account components as
// desktop/iPad. A phone browser has no top bar, so without the bell here its
// alerts were reachable from nowhere (plan §6.1).
export const MobileWebHomeHeader = ({ onLogout }: MobileWebHomeHeaderProps): React.JSX.Element => {
  return (
    <header className="mobile-web-home-header">
      <TeamSwitcher variant="mobile-header" />
      <div className="flex shrink-0 items-center gap-2">
        <RecentChannelsControl buttonClassName="mobile-web-home-action" />
        <AlertsBell buttonClassName="mobile-web-home-action" />
        <UserMenuTrigger
          className="mobile-web-home-action"
          onLogout={onLogout}
          placement="topbar"
          ringColor="var(--rail)"
        />
      </div>
    </header>
  )
}
