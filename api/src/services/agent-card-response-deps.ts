import type { CloudBrowserConnectionProbeDeps } from '@nessie/browser-cloud'
import type { CredentialStore } from '@nessie/dashboard'
import type { RouteDeps } from '../routes/types.js'

export type ResponseDeps = Pick<
  RouteDeps,
  | "encryptionKeyRing"
  | "fileService"
  | "buildChannelRealtimeScopes"
  | "mcpSecretStore"
  | "messageMemoryCaptureConfig"
  | "humanAuthority"
  | "uoaAssuranceResolver"
  | "prisma"
  | "realtimeHub"
> & {
  authSecret?: string;
  config?: RouteDeps['config'];
  subscriptionSecrets?: RouteDeps['subscriptionSecrets'];
  secretVault?: RouteDeps['secretVault'];
  browserCloudClientFactory?: CloudBrowserConnectionProbeDeps["clientFactory"];
  dashboardCredentials: CredentialStore;
  /** Reads the live name an email signature shows. */
  personDisplays?: RouteDeps['personDisplays'];
};
