export { SignInSurface, SIGN_IN_COPY } from './SignInSurface'
export type { SignInSurfaceProps } from './SignInSurface'
export { SignInShowcase, SIGN_IN_SHOWCASE_SLIDES } from './SignInShowcase'
export type { ShowcaseSceneId, ShowcaseSlide } from './SignInShowcase'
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

// The scripted Nessie window and its scenes, shared by the homepage tour and
// the sign-in showcase (styles: `@nessie/sign-in-surface/story.css`).
export { story, type StoryId } from './story/content'
export { CtoScene } from './story/cto-scene'
export type { Beat, SceneProps } from './story/engine'
export { ComplianceScene, GrantsScene, complianceBeats, grantsBeats } from './story/scenes-research'
export { GateBuildScene, GatePlanScene, gateBuildBeats, gatePlanBeats } from './story/scenes-gate'
export { SalesScene, salesBeats } from './story/scenes-sales'
// The words of every scene, one object: English by default, a language passed
// through the provider (the site) or left alone (the sign-in page).
export { StoryCopyProvider, useStoryCopy } from './story/copy-context'
export { storyCopyEnglish } from './story/copy-en'
export type { StoryCopy } from './story/copy'
