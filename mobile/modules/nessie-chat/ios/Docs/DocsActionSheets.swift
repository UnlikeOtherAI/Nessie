import NessieUI
import SwiftUI

/// Something a person asked to do with one or more pages of a space.
enum DocsRequest: Equatable {
  case rename(DocsPage)
  case move([DocsPage])
  case delete([DocsPage])
  case download([DocsPage])
  case reindex(DocsPage)
  case publish(DocsPage)
  case info(DocsPage)
  /// The top of a space, which is no page.
  case spaceInfo(id: String, name: String)
  case spaceAccess(id: String, settings: Bool)
}

/// Carries out a request: the name sheet, the destination sheet, the questions before a delete, or the download.
struct DocsActions: ViewModifier {
  let api: ChatAPI
  @Binding var request: DocsRequest?
  /// Goes to an address that a sheet leads to.
  var navigate: (String) -> Void = { _ in }
  /// Called after something changed; true when the pages asked about are gone from where they were.
  let changed: (Bool) -> Void

  @State private var name = ""
  @State private var busy = false
  @State private var deletion: DocsDeleteCopy?
  @State private var confirming = false
  @State private var final = false
  @State private var shared: DocsSharedFile?
  @State private var toast: NessieToast?

  func body(content: Content) -> some View {
    content
      .onChange(of: request) { _, value in Task { await start(value) } }
      .nessieSheet(
        docsText("action.rename"), isPresented: renaming, size: .medium,
        confirm: NessieSheetAction(
          docsText("action.save"),
          disabled: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy, isLoading: busy
        ) { Task { await rename() } }
      ) {
        NessieFormField(docsText("field.title"), isRequired: true) {
          NessieTextField(docsText("field.titlePlaceholder"), text: $name)
        }
        .nessiePageMargin()
      }
      .nessieSheet(docsText("action.moveOrCopy"), isPresented: moving, size: .large) {
        if case .move(let pages) = request {
          DocsMoveSheet(api: api, pages: pages) { gone in
            request = nil
            changed(gone)
          }
        }
      }
      .nessieSheet(docsText("info.title"), isPresented: informing, size: .large) {
        switch request {
        case .info(let page): DocsInfoSheet(api: api, subject: .page(page), reindexed: { changed(false) })
        case .spaceInfo(let id, let name): DocsInfoSheet(api: api, subject: .space(id: id, name: name))
        default: EmptyView()
        }
      }
      .nessieSheet(docsText("share.menu"), isPresented: accessing, size: .large) {
        if case .spaceAccess(let id, let settings) = request {
          DocsSpaceAccess(api: api, spaceID: id, offersSettings: settings) { address in
            request = nil
            navigate(address)
          }
        }
      }
      .nessieConfirm(
        deletion?.title(final: final) ?? "", isPresented: $confirming,
        message: deletion?.message(final: final), confirmTitle: deletion?.confirm(final: final) ?? "",
        cancelTitle: docsText("action.cancel")
      ) { answer() }
      .sheet(item: $shared) { file in DocsShareSheet(url: file.url) }
      .nessieToast($toast)
  }

  private var renaming: Binding<Bool> {
    Binding(
      get: { if case .rename = request { return true } else { return false } },
      set: { if !$0 { request = nil } })
  }

  private var moving: Binding<Bool> {
    Binding(
      get: { if case .move = request { return true } else { return false } },
      set: { if !$0 { request = nil } })
  }

  private var informing: Binding<Bool> {
    Binding(
      get: {
        switch request {
        case .info, .spaceInfo: return true
        default: return false
        }
      },
      set: { if !$0 { request = nil } })
  }

  private var accessing: Binding<Bool> {
    Binding(
      get: { if case .spaceAccess = request { return true } else { return false } },
      set: { if !$0 { request = nil } })
  }

  @MainActor private func start(_ value: DocsRequest?) async {
    switch value {
    case .rename(let page):
      name = page.title
    case .delete(let pages):
      var count: Int?
      if pages.count == 1, let folder = pages.first, folder.kind == "folder" {
        count = await DocsAPI.folderCount(api, folderID: folder.id)
      }
      // The question holds what it asks about, so the same request can be made again after a cancel.
      request = nil
      deletion = DocsDeleteCopy(pages: pages, folderCount: count)
      final = false
      confirming = true
    case .download(let pages):
      request = nil
      await download(pages)
    case .reindex(let page):
      request = nil
      await reindex(page)
    case .publish(let page):
      request = nil
      await publish(page)
    case .move, .info, .spaceInfo, .spaceAccess, nil:
      break
    }
  }

  @MainActor private func reindex(_ page: DocsPage) async {
    do {
      try await DocsAPI.reindex(api, pageID: page.id)
      changed(false)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("indexing.couldNotStart"))
    }
  }

  @MainActor private func publish(_ page: DocsPage) async {
    do {
      _ = try await DocsAPI.publish(api, page: page)
      toast = NessieToast(docsText("toast.published"))
      changed(false)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }

  @MainActor private func rename() async {
    guard case .rename(let page) = request, !busy else { return }
    busy = true
    defer { busy = false }
    do {
      _ = try await DocsAPI.rename(api, id: page.id, title: name.trimmingCharacters(in: .whitespacesAndNewlines))
      request = nil
      changed(false)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }

  /// The first answer to a delete that takes more than was pointed at brings up the second question.
  private func answer() {
    guard let deletion else { return }
    if deletion.asksTwice, !final {
      final = true
      // The first alert has to be gone before the second can be shown.
      Task { @MainActor in confirming = true }
      return
    }
    Task { await delete(deletion.pages) }
  }

  @MainActor private func delete(_ pages: [DocsPage]) async {
    var deleted = false
    do {
      // One at a time, stopping at the first refusal, so what was deleted is what is missing.
      for page in pages {
        try await DocsAPI.delete(api, pageID: page.id)
        deleted = true
      }
    } catch {
      toast = NessieToast(
        pages.count > 1 ? docsText("delete.failed")
          : (error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
    if deleted { changed(true) }
  }

  @MainActor private func download(_ pages: [DocsPage]) async {
    toast = NessieToast(docsText("download.preparing"))
    do {
      let url = try await DocsDownload.prepare(api, pages: pages)
      guard api.isActive else { return }
      toast = nil
      shared = DocsSharedFile(url: url)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("download.failed"))
    }
  }
}

extension DocsPage {
  /// The publish, rename, move, download and delete entries of a page's own menu.
  /// `tell` is offered only to people who may have an agent told when this changes.
  func rowActions(
    writable: Bool, tell: (() -> Void)? = nil, _ ask: @escaping (DocsRequest) -> Void
  ) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if writable, canPublish, latestVersion != nil {
      items.append(NessieMenuItem(docsText("action.publish"), icon: .rocket) { ask(.publish(self)) })
    }
    if writable {
      items.append(NessieMenuItem(docsText("action.rename"), icon: .pencil) { ask(.rename(self)) })
    }
    items.append(NessieMenuItem(docsText("action.moveOrCopy"), icon: .folder) { ask(.move([self])) })
    items.append(NessieMenuItem(docsText("action.download"), icon: .download) { ask(.download([self])) })
    items.append(NessieMenuItem(docsText("info.title"), icon: .info) { ask(.info(self)) })
    if let tell { items.append(NessieMenuItem(docsText("action.tellAgent"), icon: .bot, action: tell)) }
    if writable, DocsBadges.failedIndexing(value) {
      items.append(NessieMenuItem(docsText("indexing.retry"), icon: .refresh) { ask(.reindex(self)) })
    }
    if writable {
      items.append(NessieMenuItem(docsText("action.delete"), icon: .trash, destructive: true) { ask(.delete([self])) })
    }
    return items
  }
}
