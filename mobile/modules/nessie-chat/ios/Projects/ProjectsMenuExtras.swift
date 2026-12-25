import NessieUI
import OSLog
import SwiftUI

/// The projects' uploaded pictures, by project id. A project without one keeps its initials.
@MainActor
func projectsPictures(api: ChatAPI, projects: [ChatValue]) async -> [String: Image] {
  var pictures: [String: Image] = [:]
  for project in projects {
    let attachment = project["avatarAttachmentId"].text
    guard !attachment.isEmpty else { continue }
    let path = "/api/attachments/" + ClientsLink.segment(attachment)
    if let bitmap = await ChatAvatarStore.shared.image(api, paths: [path]) {
      pictures[project.id] = Image(uiImage: bitmap)
    }
    if Task.isCancelled { break }
  }
  return pictures
}
