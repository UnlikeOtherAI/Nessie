import NessieUI
import SwiftUI

/// Older computers may omit the bridge. A bridge without a session list has not checked yet.
func codingSessionsUnchecked(_ access: ChatValue) -> Bool {
  guard let bridge = access["localMcp"].items.first(where: { $0["server"].text == "coding-sessions" }) else {
    return false
  }
  if case .array = bridge["codingSessions"] { return false }
  return true
}

func canCloseCodingSession(_ row: ChatValue) -> Bool {
  row["origin"].text != "external" && !["closed", "failed"].contains(row["status"].text)
    && !row["ownerKey"].text.isEmpty && !row["sessionId"].text.isEmpty
}

/// Viewer addresses and the pairing owner's close key stay out of the snapshot store.
struct DevSessionAccess: View {
  let api: ChatAPI
  let machine: String
  let session: String
  let base: String
  let canShare: Bool
  let revision: Int
  let navigate: (String) -> Void
  let refresh: () -> Void
  @State private var record: ChatValue?
  @State private var closing = false
  @State private var sharing = false
  @State private var failed = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible

  private var collection: String { "/api/v1/executors/" + ClientsLink.segment(machine) + "/coding-sessions" }

  var body: some View {
    Section {
      if let ticket = record?["ticketWork"]["ticket"], !ticket["taskId"].text.isEmpty {
        NessieListRow(ticket["title"].text, accessory: .chevron) {
          navigate("/projects/" + ClientsLink.segment(ticket["projectId"].text) + "/board?task="
            + ClientsLink.segment(ticket["taskId"].text))
        }
      }
      if let record, record["canClose"].yes, canCloseCodingSession(record) {
        let pending = closing || record["closing"].yes
        NessieButton(devText(pending ? "watch.closing" : "watch.close"), destructive: true) {
          close(record)
        }.disabled(pending)
      }
      if failed { NessieNotice(devText("watch.closeFailed"), tone: .danger) }
      if canShare {
        NessieButton(devText(sharing ? "common.cancel" : "chat.share")) { sharing.toggle() }
        if sharing { DevSessionViewers(api: api, path: base + "/shares") }
      }
    }
    .task(id: visible && phase == .active ? revision : -1) {
      record = nil
      guard visible, phase == .active else { return }
      while !Task.isCancelled && api.isActive {
        record = await read()
        try? await Task.sleep(for: .seconds(20))
      }
    }
  }

  /// The computer's own record of the session, which only its administrators are given.
  private func read() async -> ChatValue? {
    let path = "/api/v1/executors/" + ClientsLink.segment(machine) + "/access"
    guard let access = try? await api.get(path), access["executorId"].text == machine,
      access["canManage"].yes, !codingSessionsUnchecked(access), !Task.isCancelled, api.isActive,
      let list = try? await api.get(collection),
      let row = list["sessions"].items.first(where: { $0["sessionId"].text == session }),
      !Task.isCancelled, api.isActive else { return nil }
    return row.devReplacing(["canClose": list["canClose"]])
  }

  private func close(_ row: ChatValue) {
    guard !closing, api.isActive else { return }
    failed = false
    closing = true
    Task {
      do {
        _ = try await api.get(collection + "/close", "POST", ["sessionId": session, "ownerKey": row["ownerKey"].text])
      } catch { failed = true; closing = false }
      refresh()
    }
  }
}

private struct DevSessionViewers: View {
  let api: ChatAPI
  let path: String
  @State private var viewers: [ChatValue]?
  @State private var email = ""
  @State private var busy = false
  @State private var loadFailed = false
  @State private var failed = false
  @State private var revision = 0

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      NessieNotice(devText("executors.sharing.description"))
      NessieTextField(devText("executors.sharing.email"), text: $email)
        .textInputAutocapitalization(.never).keyboardType(.emailAddress).disabled(busy)
      NessieButton(devText("executors.sharing.add")) { change(nil) }
        .disabled(busy || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      if failed { NessieNotice(devText("executors.sharing.error"), tone: .danger) }
      if let viewers {
        if viewers.isEmpty { NessieNotice(devText("executors.sharing.private")) }
        ForEach(viewers, id: \.self) { viewer in
          NessieListRow(viewer["email"].text, subtitle: viewer["displayName"].text)
          NessieButton(devText("executors.sharing.remove"), destructive: true) {
            change(viewer["userId"].text)
          }.disabled(busy)
        }
      } else if loadFailed {
        NessieNotice(devText("executors.sharing.loadError"), tone: .danger)
        NessieButton(devText("monitor.retry")) { revision += 1 }
      } else { ProgressView(devText("executors.sharing.loading")) }
      NessieNotice(devText("executors.sharing.doorway"))
    }
    .task(id: revision) {
      loadFailed = false
      do { viewers = try await api.get(path).items } catch { if !Task.isCancelled { loadFailed = true } }
    }
  }

  private func change(_ user: String?) {
    guard !busy, api.isActive else { return }
    failed = false
    busy = true
    Task {
      defer { busy = false }
      do {
        if let user {
          _ = try await api.get(path + "/" + ClientsLink.segment(user), "DELETE")
        } else {
          _ = try await api.get(path, "POST", ["email": email.trimmingCharacters(in: .whitespacesAndNewlines)])
          email = ""
        }
        viewers = nil
        revision += 1
      } catch { failed = true }
    }
  }
}
