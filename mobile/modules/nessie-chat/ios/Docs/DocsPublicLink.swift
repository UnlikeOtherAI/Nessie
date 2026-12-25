import NessieUI
import SwiftUI
import UIKit

/// The link that opens a page without signing in, with its download limits for files.
struct DocsPublicLink: View {
  let api: ChatAPI
  let page: DocsPage

  @State private var read: ChatValue?
  @State private var names = DocsNames()
  @State private var failure: String?
  @State private var notice: String?
  @State private var busy = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieDivider()
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let notice { NessieNotice(notice, tone: .success).nessiePageMargin() }
      if let read {
        controls(read)
      } else if failure == nil {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
  }

  private var organization: [String: String] { ["organization": docsText("link.yourOrganization")] }

  @ViewBuilder private func controls(_ read: ChatValue) -> some View {
    let link = read["link"]
    let exists = !link["url"].text.isEmpty
    let blocked = read["blockedBy"].text
    let manages = read["canManage"].yes
    let download = link["download"]
    let limited = !download["mode"].text.isEmpty
    let opens = exists && blocked.isEmpty && download["available"] != .flag(false)
    let offersDownloads = read["downloadOnly"].yes || page.kind == "file"
    if !exists, blocked.isEmpty, manages {
      if offersDownloads {
        DocsDownloadPolicyForm(busy: busy) { policy in
          Task { await write { try await DocsAPI.createPublicLink(api, pageID: page.id, policy: policy) } }
        }
      } else {
        toggle(exists: false, label: "link.anyone")
      }
    } else if limited {
      policy(download, manages: manages)
    } else if manages, blocked.isEmpty || exists {
      toggle(exists: exists, label: blocked.isEmpty ? "link.anyone" : "link.keep")
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(docsText(opens ? "link.anyone" : "link.off")).nessieText(.bodyStrong, .ink)
        Text(docsText("link.anyoneDescription", organization)).nessieText(.footnote, .inkMuted)
      }
      .nessiePageMargin()
    }
    if !blocked.isEmpty { refusal(blocked) }
    if exists {
      if opens { address(link, limited: limited, manages: manages) }
      Text(docsText("link.sharedByOn", [
        "name": names.name("user", link["createdByUserId"].text), "date": DevTime.dateTime(link["createdAt"].text)
      ]))
      .nessieText(.caption, .inkMuted).nessiePageMargin()
    }
    if !manages { Text(docsText("link.askEditor")).nessieText(.caption, .inkMuted).nessiePageMargin() }
  }

  private func toggle(exists: Bool, label: String) -> some View {
    NessieSwitchRow(
      docsText(label), detail: docsText("link.anyoneDescription", organization),
      isOn: Binding(get: { exists }, set: { on in
        Task {
          await write {
            if on {
              try await DocsAPI.createPublicLink(api, pageID: page.id, policy: nil)
            } else {
              try await DocsAPI.stopPublicLink(api, pageID: page.id)
            }
          }
        }
      }),
      isBusy: busy)
  }

  @ViewBuilder private func policy(_ download: ChatValue, manages: Bool) -> some View {
    let mode = download["mode"].text
    let expires = download["expiresAt"].text
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(docsText("download.mode." + mode)).nessieText(.bodyStrong, .ink)
      if case .number = download["remaining"] {
        Text(docsText("download.remaining", ["total": String(download["remaining"].count)])).nessieText(.label, .ink)
      }
      if !expires.isEmpty {
        Text(docsText("download.ends", ["date": DevTime.dateTime(expires)])).nessieText(.label, .ink)
      } else if mode == "email" {
        Text(docsText("download.hour")).nessieText(.label, .inkMuted)
      }
      if download["available"] == .flag(false) {
        Text(docsText("link.unavailable")).nessieText(.label, .dangerText)
      }
    }
    .nessiePageMargin()
    if manages {
      NessieButton(docsText("link.stop"), destructive: true, fullWidth: true, isLoading: busy) {
        Task { await write { try await DocsAPI.stopPublicLink(api, pageID: page.id) } }
      }
      .nessiePageMargin()
    }
  }

  private func refusal(_ blocked: String) -> some View {
    let reason: String
    switch blocked {
    case "policy":
      reason = docsText("link.blockedPolicy", organization) + " " + docsText("link.askAdmin")
    case "sensitivity":
      reason = docsText("link.blockedSensitivity")
    default:
      switch page.kind {
      case "spreadsheet": reason = docsText("link.blockedSpreadsheet")
      case "folder": reason = docsText("link.blockedFolder")
      case "package": reason = docsText("link.blockedPackage")
      default: reason = docsText("link.blockedKind")
      }
    }
    return NessieNotice(docsText("link.blockedHeadline") + " " + reason, tone: .info).nessiePageMargin()
  }

  @ViewBuilder private func address(_ link: ChatValue, limited: Bool, manages: Bool) -> some View {
    Text(link["url"].text).nessieText(.footnote, .inkMuted).textSelection(.enabled).nessiePageMargin()
    NessieButton(docsText("link.copy"), icon: .copy, fullWidth: true) {
      UIPasteboard.general.string = link["url"].text
      notice = docsText("link.copied")
    }
    .nessiePageMargin()
    if !limited {
      Text(docsText("link.revocation")).nessieText(.caption, .inkMuted).nessiePageMargin()
    } else if manages {
      DocsLinkEmail(link: link, busy: busy) { email in
        Task {
          await write(done: docsText("download.sent")) {
            try await DocsAPI.emailPublicLink(api, pageID: page.id, email: email, createdAt: link["createdAt"].text)
          }
        }
      }
    }
  }

  @MainActor private func load() async {
    do {
      let found = try await DocsAPI.publicLink(api, pageID: page.id)
      if !found["link"]["url"].text.isEmpty { names = await DocsNames.load(api) }
      read = found
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("share.loadFailed")
    }
  }

  @MainActor private func write(done: String? = nil, _ change: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      failure = nil
      notice = nil
      try await change()
      notice = done
      await load()
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("link.saveFailed")
      await load()
    }
  }
}
