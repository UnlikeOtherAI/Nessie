export { SignInSurface } from './SignInSurface'
export type { SignInSurfaceProps } from './SignInSurface'
export { AppDownloads } from './AppDownloads'
export type { AppDownloadsCopy } from './AppDownloads'
export {
  APP_DOWNLOADS,
  EXECUTOR_DOWNLOADS,
  LATEST_RELEASE_DOWNLOAD_BASE,
  RELEASES_PAGE,
  downloadUrl,
} from './downloads'
export type { AppDownload } from './downloads'
export { NESSIE_DOCS_URL, NESSIE_WEBSITE_ORIGIN } from './website'

// The teams a browser is signed into: one read and one list, shared by the
// homepage's "You're signed in" band and the sign-in page.
export { LANDING_TEAMS_PATH, fetchLandingTeams } from './landing-teams'
export type { LandingTeam, LandingTeamsFetch } from './landing-teams'
export { SignedInTeamsList } from './SignedInTeamsList'
export type { SignedInTeamsCopy } from './SignedInTeamsList'

// The scripted Nessie window and its scenes, played by the homepage tour
// (styles: `@nessie/sign-in-surface/story.css`).
export { story, type StoryId } from './story/content'
export { CtoScene } from './story/cto-scene'
export type { Beat, SceneProps } from './story/engine'
export { ComplianceScene, GrantsScene, complianceBeats, grantsBeats } from './story/scenes-research'
export { GateBuildScene, GatePlanScene, gateBuildBeats, gatePlanBeats } from './story/scenes-gate'
export { SalesScene, salesBeats } from './story/scenes-sales'
// The words of every scene, one object: English by default, a language passed
// through the provider (the site).
export { StoryCopyProvider, useStoryCopy } from './story/copy-context'
export { storyCopyEnglish } from './story/copy-en'
export type { StoryCopy } from './story/copy'
