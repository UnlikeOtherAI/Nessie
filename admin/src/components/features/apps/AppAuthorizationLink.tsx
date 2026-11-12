import { appText } from '../../../i18n/apps'

/** The same explicit provider-consent doorway in Apps and chat. URL is never persisted. */
export const AppAuthorizationLink = ({ onFollow, url }: { onFollow?: () => boolean; url: string }) => (
  <a className="admin-button admin-button-secondary admin-button-compact" href={url}
    onClick={onFollow ? event => { if (!onFollow()) event.preventDefault() } : undefined}
    rel="noopener noreferrer" target="_blank">
    {appText('connect.openSignIn')}
  </a>
)
