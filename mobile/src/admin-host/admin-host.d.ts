/// <reference types="expo/types" />

/**
 * Metro finds these modules in admin/src (metro-admin-resolve.js). Only their seam is typed here, so the app's
 * type check does not read the web app's source.
 */
type NessieAdminHostModule = import('../../../admin/src/pages/admin/native-admin/host/contract').AdminHostModule
type NessieAdminMenusModule = import('../../../admin/src/pages/admin/native-admin/host/contract').AdminMenusModule

declare module '@nessie/admin-host' {
  const host: NessieAdminHostModule
  export default host
}

declare module '@nessie/admin-menus' {
  const menus: NessieAdminMenusModule
  export default menus
}
