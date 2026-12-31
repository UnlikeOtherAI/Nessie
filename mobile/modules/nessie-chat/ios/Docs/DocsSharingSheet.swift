import NessieUI
import SwiftUI
import UIKit

/// Who can see a page. Personal documents are shared here; everything else says who decides.
struct DocsSharingSheet: View {
  let api: ChatAPI
  let page: DocsPage
  /// Closes the sheet and goes to an address.
  let follow: (String) -> Void

  @State private var info: ChatValue?
  @State private var people: [DocsPerson] = []
  @State private var shares: [ChatValue] = []
  @State private var names = DocsNames()
  @State private var level = "view"
  @State private var picking = false
  @State private var chosen: String?
  /// The person whose row was tapped.
  @State private var changing: String?
  @State private var failure: String?
  @State private var copied = false
  /// The link handed to the system's share sheet.
  @State private var handed: DocsSharedFile?
  @State private var busy = false
  @State private var settings = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if settings {
        DocsSpaceSettings(api: api, spaceID: page.spaceID) { follow("/knowledge-base") }
      } else if let access = info?["access"] {
        if access["mode"].text == "personal", access["canShare"].yes {
          owned
        } else {
          DocsAccessReadout(
            api: api, access: access, projectName: info?["home"]["projectName"].text ?? "", names: names, follow: follow,
            openSettings: { settings = true }, leave: leave)
        }
        DocsPublicLink(api: api, page: page)
        internalCopy
      } else if failure == nil {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
    .nessieSelectSheet(
      docsText("share.addPerson"), isPresented: $picking, options: candidates, selection: $chosen,
      emptyTitle: docsText("share.noPeople"))
    .onChange(of: chosen) {
      guard let id = chosen else { return }
      chosen = nil
      Task { await write { try await DocsAPI.share(api, pageID: page.id, userID: id, access: level) } }
    }
    .nessieActions(
      docsText("share.access"),
      isPresented: Binding(get: { changing != nil }, set: { if !$0 { changing = nil } }),
      items: levelActions, cancelTitle: docsText("action.cancel"))
  }

  private var candidates: [NessieOption<String>] {
    let granted = Set(shares.map { $0["granteeUserId"].text })
    return people.filter { $0.id != api.userID && !granted.contains($0.id) }.map { NessieOption($0.id, $0.name) }
  }

  private var levelActions: [NessieMenuItem] {
    guard let user = changing else { return [] }
    func set(_ access: String) {
      Task { await write { try await DocsAPI.setShare(api, pageID: page.id, userID: user, access: access) } }
    }
    return [
      NessieMenuItem(docsText("share.canView"), icon: .eye) { set("view") },
      NessieMenuItem(docsText("share.canEdit"), icon: .pencil) { set("edit") },
      NessieMenuItem(docsText("share.remove"), icon: .trash, destructive: true) {
        Task { await write { try await DocsAPI.unshare(api, pageID: page.id, userID: user) } }
      }
    ]
  }

  private var subject: String {
    switch page.kind {
    case "folder": return docsText("share.subjectFolder")
    case "file": return docsText("share.subjectFile")
    case "spreadsheet": return docsText("share.subjectSpreadsheet")
    default: return docsText("share.subjectDocument")
    }
  }

  private func name(of userID: String) -> String {
    people.first { $0.id == userID }?.name ?? names.name("user", userID)
  }

  @ViewBuilder private var owned: some View {
    Text(docsText("share.intro", ["subject": subject])).nessieText(.footnote, .inkMuted).nessiePageMargin()
    NessieSegmentedControl(docsText("share.access"), selection: $level, options: [
      NessieOption("view", docsText("share.canView")), NessieOption("edit", docsText("share.canEdit"))
    ])
    .nessiePageMargin()
    NessieButton(docsText("share.addPerson"), icon: .personAdd, fullWidth: true, isLoading: busy) { picking = true }
      .nessiePageMargin()
    NessieSection(docsText("share.hasAccess")) {
      NessieListRow(name(of: api.userID), subtitle: docsText("share.owner"), leading: .icon(.person))
      ForEach(shares, id: \.id) { share in
        let user = share["granteeUserId"].text
        NessieListRow(
          name(of: user), subtitle: docsText(share["access"].text == "edit" ? "share.canEdit" : "share.canView"),
          leading: .icon(.person), accessory: .chevron
        ) { changing = user }
      }
    }
    if shares.isEmpty { Text(docsText("share.onlyYou")).nessieText(.footnote, .inkMuted).nessiePageMargin() }
    Text(docsText("share.openSentence") + " " + docsText("share.searchSentence"))
      .nessieText(.caption, .inkSubtle).nessiePageMargin()
  }

  @ViewBuilder private var internalCopy: some View {
    if api.adminOrigin != nil {
      NessieButton(docsText("share.copyInternal"), icon: .link, fullWidth: true) { Task { await copyInternal() } }
      .nessiePageMargin()
      NessieButton(docsText("share.shareLink"), icon: .share, fullWidth: true) { Task { await shareInternal() } }
        .nessiePageMargin()
        .sheet(item: $handed) { DocsShareSheet(url: $0.url) }
      if copied { NessieNotice(docsText("share.internalCopied"), tone: .success).nessiePageMargin() }
    }
  }

  /// Gives back what somebody else shared.
  @MainActor private func leave() async {
    await write { try await DocsAPI.unshare(api, pageID: page.id, userID: api.userID) }
    if failure == nil { follow("/knowledge-base") }
  }

  @MainActor private func copyInternal() async {
    do {
      failure = nil
      guard let link = try await DocsAPI.internalLink(api, page: page) else { return }
      UIPasteboard.general.string = link
      copied = true
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func shareInternal() async {
    do {
      failure = nil
      guard let link = try await DocsAPI.internalLink(api, page: page), let url = URL(string: link) else { return }
      handed = DocsSharedFile(url: url)
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func load() async {
    do {
      let found = try await DocsAPI.info(api, pageID: page.id)
      names = await DocsNames.load(api)
      if found["access"]["mode"].text == "personal", found["access"]["canShare"].yes {
        people = try await DocsAPI.teamPeople(api)
        shares = try await DocsAPI.shares(api, pageID: page.id)
      }
      info = found
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("share.loadFailed")
    }
  }

  @MainActor private func write(_ change: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      failure = nil
      try await change()
      shares = info?["access"]["canShare"].yes == true ? try await DocsAPI.shares(api, pageID: page.id) : shares
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }
}

/// A folder's sharing and its space's settings, opened from the browser's menu.
struct DocsFolderSheets: ViewModifier {
  let api: ChatAPI
  let folder: DocsPage?
  let spaceID: String
  @Binding var sharing: Bool
  @Binding var settings: Bool
  let navigate: (String) -> Void
  let changed: () -> Void
  let deleted: () -> Void

  func body(content: Content) -> some View {
    content
      .nessieSheet(docsText("share.title", ["title": folder?.title ?? ""]), isPresented: $sharing, size: .large) {
        if let folder {
          DocsSharingSheet(api: api, page: folder) {
            sharing = false
            navigate($0)
          }
        }
      }
      .nessieSheet(docsText("space.settings"), isPresented: $settings, size: .large) {
        DocsSpaceSettings(api: api, spaceID: spaceID) {
          settings = false
          deleted()
        }
      }
      .onChange(of: settings) {
        if !settings { changed() }
      }
  }
}
