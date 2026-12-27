import Foundation

/// The read behind the Archived channels section (`ChannelsHomeArchived.swift`, which the host check
/// builds without the store).
extension ChannelsHomeStore {
  /// Read when the section opens, and again with every re-read of the menu while it stays open.
  func loadArchivedChannels() async {
    guard let api, api.isActive else { return }
    let rooms = await ChannelsHomeData.readArchivedChannels(api)
    guard api.isActive, !Task.isCancelled, data != nil else { return }
    if let rooms { data?.archivedChannels = rooms }
    // A list already on screen stays; only a section with nothing to show says it failed.
    data?.archivedChannelsFailed = rooms == nil && data?.archivedChannels == nil
    if let current = data { api.cachedHome = current }
    compose()
  }
}
