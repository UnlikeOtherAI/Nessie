import Foundation
import PhotosUI
import SwiftUI

enum DocsDesignKind: String {
  case website, wireframe

  var title: String { self == .website ? "design.website.title" : "wireframe.new" }
  var name: String { "design." + rawValue + ".name" }
  var example: String { "design." + rawValue + ".example" }
}

/// Where a new design goes, and the names that are taken there.
struct DocsDesignPlace {
  let spaceID: String
  let parentID: String?
  let taken: Set<String>
}

struct DocsDesignWish {
  let kind: DocsDesignKind
  /// What it is for, in the person's words: the first thing the designer is asked. Empty: nothing is asked yet.
  let brief: String
  /// Empty: it is named after the brief.
  let name: String
  /// The person's own pictures for the page, kept beside it.
  let photos: [PhotosPickerItem]
}

/// The page is there whatever became of the rest: one that was not `asked` for can be in its own chat.
struct DocsStartedDesign {
  let pageID: String
  let asked: Bool
}

/// The page is made and the designer asked before it opens, so the work is under way when the person arrives. The
/// same steps live in docs/DocsDesignStart.kt, and in `design-hooks.ts` on the web.
extension DocsDesignChats {
  static let mostPhotos = 8

  private struct Blank: Decodable, Sendable {
    let title: String
    let body: String
  }

  static func start(
    _ api: ChatAPI, _ wish: DocsDesignWish, in place: DocsDesignPlace
  ) async throws -> DocsStartedDesign {
    let request = [
      "screen": "", "action": "startDesign", "kind": wish.kind.rawValue, "brief": wish.brief, "name": wish.name,
      "title": docsText(wish.kind.name), "home": docsText("wireframe.home"),
      "language": chatLocale().identifier(.bcp47)
    ]
    guard let blank = try await DrawingReader.ask(request, for: Blank.self) else {
      throw ChatFailure(message: docsText("design.failed"))
    }
    let page: DocsPage
    if wish.kind == .website {
      let file = try DocsPickedFile(text: blank.body, name: blank.title + ".html")
      defer { file.discard() }
      page = try await DocsAPI.uploadFile(api, spaceID: place.spaceID, parentID: place.parentID, file: file)
    } else {
      page = try await DocsAPI.createPage(
        api, spaceID: place.spaceID, parentID: place.parentID, kind: "package", title: blank.title, body: blank.body)
    }
    let pictures = await save(wish.photos, api, in: place)
    guard !wish.brief.isEmpty else { return DocsStartedDesign(pageID: page.id, asked: true) }
    do {
      try await ask(
        api, page: page, words: wish.brief, pictures: pictures, missedPhotos: pictures.count < wish.photos.count,
        isNew: true)
      return DocsStartedDesign(pageID: page.id, asked: true)
    } catch {
      NSLog("Docs: the designer was not asked: %@", error.localizedDescription)
      return DocsStartedDesign(pageID: page.id, asked: false)
    }
  }

  /// Saves the photos under names the folder does not have yet. What comes back are the names of those that were saved.
  private static func save(_ photos: [PhotosPickerItem], _ api: ChatAPI, in place: DocsDesignPlace) async -> [String] {
    var taken = place.taken
    var saved: [String] = []
    for photo in photos {
      guard let bytes = try? await photo.loadTransferable(type: Data.self),
        let jpeg = await Task.detached(operation: { DocsPicture.jpeg(bytes) }).value else { continue }
      let name = (1...).lazy.map { "photo-\($0).jpg" }.first { !taken.contains($0) } ?? "photo.jpg"
      taken.insert(name)
      do {
        let path = DocsAPI.filesPath(spaceID: place.spaceID, parentID: place.parentID)
        _ = try await api.upload(jpeg, name: name, mime: "image/jpeg", path: path)
        saved.append(name)
      } catch {
        NSLog("Docs: a photo was not saved: %@", error.localizedDescription)
      }
    }
    return saved
  }
}
