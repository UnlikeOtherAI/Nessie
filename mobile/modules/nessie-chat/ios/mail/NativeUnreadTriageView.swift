import SwiftUI
import UIKit

struct NativeUnreadTriageView: View {
  enum FilterTab: String, CaseIterable, Identifiable {
    case all, projects, direct, shared
    var id: String { rawValue }
    var title: String {
      switch self {
      case .all: return L("All")
      case .projects: return L("Projects")
      case .direct: return L("Direct")
      case .shared: return L("Shared")
      }
    }
  }

  private struct TriageEntry: Identifiable {
    let model: InboxTriageRowModel
    let lastMessageAt: String
    let channelID: String
    let groupTitle: String?
    var id: String { model.id }
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let scope: ChatPath.InboxTriageScope
  let navigate: (String) -> Void
  let bar: ChatPageBar?

  @State private var summary: ChatValue = .null
  @State private var filterTab: FilterTab = .all
  @State private var loading = false
  @State private var markingAll = false
  @State private var busyChannels: Set<String> = []
  @State private var error: String?

  private var title: String {
    switch scope {
    case .all: return L("Unread messages")
    case .direct: return L("Direct")
    case .shared: return L("Shared")
    case .project(let projectID):
      return summary["projects"].items.first { $0["projectId"].text == projectID }?["name"].text
        ?? L("Project")
    }
  }

  private var visibleEntries: [TriageEntry] {
    var result: [TriageEntry] = []
    func mapChannel(_ ch: ChatValue, kind: String, groupTitle: String?) -> TriageEntry? {
      let channelID = ch["channelId"].text
      let href = ch["href"].text
      let unread = ch["unreadCount"].count
      guard !channelID.isEmpty, !href.isEmpty, unread > 0 else { return nil }
      let preview = ch["preview"].text.isEmpty ? L("New message") : ch["preview"].text
      let model = InboxTriageRowModel(
        id: kind + ":" + channelID,
        kind: kind,
        title: ch["label"].text,
        subtitle: preview,
        unreadCount: unread,
        href: href
      )
      return TriageEntry(
        model: model,
        lastMessageAt: ch["lastMessageAt"].text,
        channelID: channelID,
        groupTitle: groupTitle
      )
    }

    switch scope {
    case .project(let projectID):
      if let proj = summary["projects"].items.first(where: { $0["projectId"].text == projectID }) {
        let name = proj["name"].text
        for ch in proj["channels"].items {
          if let row = mapChannel(ch, kind: "project", groupTitle: name) { result.append(row) }
        }
      }
    case .direct:
      for ch in summary["direct"].items {
        if let row = mapChannel(ch, kind: "direct", groupTitle: L("Direct")) { result.append(row) }
      }
    case .shared:
      for ch in summary["shared"].items {
        if let row = mapChannel(ch, kind: "shared", groupTitle: L("Shared")) { result.append(row) }
      }
    case .all:
      if filterTab == .all || filterTab == .projects {
        for proj in summary["projects"].items {
          let name = proj["name"].text
          for ch in proj["channels"].items {
            if let row = mapChannel(ch, kind: "project", groupTitle: name) { result.append(row) }
          }
        }
      }
      if filterTab == .all || filterTab == .direct {
        for ch in summary["direct"].items {
          if let row = mapChannel(ch, kind: "direct", groupTitle: L("Direct")) { result.append(row) }
        }
      }
      if filterTab == .all || filterTab == .shared {
        for ch in summary["shared"].items {
          if let row = mapChannel(ch, kind: "shared", groupTitle: L("Shared")) { result.append(row) }
        }
      }
    }
    return result
  }

  private var nextUnreadQueuePath: String? {
    if case .project(let current) = scope,
       let nextProj = summary["projects"].items.first(where: {
         $0["projectId"].text != current && $0["unreadCount"].count > 0
       }) {
      return "/channels/inbox/projects/" + nextProj["projectId"].text
    }
    if scope != .direct, summary["directUnreadTotal"].count > 0 {
      return "/channels/inbox/direct"
    }
    if scope != .shared, summary["sharedUnreadTotal"].count > 0 {
      return "/channels/inbox/shared"
    }
    return nil
  }

  var body: some View {
    VStack(spacing: 0) {
      headerControls
      Divider().overlay(palette.divider)
      content
    }
    .background(palette.surface)
    .foregroundStyle(palette.text)
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if bar == nil, !visibleEntries.isEmpty {
        ToolbarItem(placement: .topBarTrailing) {
          Button(L("Mark all as read")) { Task { await markAllRead() } }
            .disabled(markingAll)
        }
      }
    }
    // Read again every 30 seconds while on screen, and at once on coming back, as the web does.
    .task(id: scenePhase == .active) {
      guard scenePhase == .active else { return }
      while !Task.isCancelled {
        await load()
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
    .refreshable { await load() }
  }

  @ViewBuilder private var headerControls: some View {
    let showsChips = scope == .all
    if showsChips || !visibleEntries.isEmpty {
      HStack(spacing: 8) {
        if showsChips {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(FilterTab.allCases) { tab in
                Button {
                  UISelectionFeedbackGenerator().selectionChanged()
                  filterTab = tab
                } label: {
                  Text(tab.title)
                    .font(.subheadline.weight(filterTab == tab ? .semibold : .medium))
                    .foregroundStyle(filterTab == tab ? palette.contentOnAccent : palette.text)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(filterTab == tab ? palette.contentAccent : palette.controlSurface, in: Capsule())
                }
                .buttonStyle(.plain)
              }
            }
          }
        } else {
          Text(String(format: L("%lld unread"), Int64(visibleEntries.reduce(0) { $0 + $1.model.unreadCount })))
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.textMuted)
          Spacer()
        }
        if bar != nil, !visibleEntries.isEmpty {
          Button(L("Mark all as read")) { Task { await markAllRead() } }
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.link)
            .disabled(markingAll)
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 8)
      .background(palette.surface)
    }
  }

  @ViewBuilder private var content: some View {
    if loading && summary == .null {
      ProgressView()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if let error, summary == .null {
      ContentUnavailableView {
        Label(L("Unread messages could not load"), systemImage: "exclamationmark.triangle")
      } description: {
        Text(error)
      } actions: {
        Button(L("Try again")) { Task { await load() } }
          .buttonStyle(.borderedProminent)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if visibleEntries.isEmpty {
      ContentUnavailableView {
        Label(L("All caught up"), systemImage: "checkmark.circle")
      } description: {
        Text(L("No unread messages in this queue."))
      } actions: {
        if let nextPath = nextUnreadQueuePath {
          Button(L("Next unread")) { navigate(nextPath) }
            .buttonStyle(.borderedProminent)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      List {
        if let error {
          Text(error)
            .font(.caption)
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
        ForEach(visibleEntries) { entry in
          triageRow(entry)
            .listRowBackground(palette.surface)
            .listRowSeparatorTint(palette.divider)
        }
      }
      .listStyle(.plain)
      .scrollContentBackground(.hidden)
      .background(palette.surface)
    }
  }

  private func triageRow(_ entry: TriageEntry) -> some View {
    Button {
      navigate(entry.model.href)
    } label: {
      HStack(alignment: .top, spacing: 10) {
        Circle()
          .fill(palette.contentAccent)
          .frame(width: 8, height: 8)
          .padding(.top, 6)
        VStack(alignment: .leading, spacing: 3) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(entry.model.title)
              .font(.body.weight(.semibold))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            Spacer(minLength: 6)
            Text(MailDateFormatting.tabular(entry.lastMessageAt))
              .font(.caption)
              .monospacedDigit()
              .foregroundStyle(palette.textMuted)
          }
          if let group = entry.groupTitle, !group.isEmpty {
            Text(group)
              .font(.caption)
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
          HStack(alignment: .top, spacing: 8) {
            Text(entry.model.subtitle)
              .font(.subheadline)
              .foregroundStyle(palette.textMuted)
              .lineLimit(2)
              .frame(maxWidth: .infinity, alignment: .leading)
            if entry.model.unreadCount > 0 {
              Text(String(entry.model.unreadCount))
                .font(.caption.bold())
                .monospacedDigit()
                .foregroundStyle(palette.contentOnAccent)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(palette.contentAccent, in: Capsule())
            }
          }
        }
      }
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(busyChannels.contains(entry.channelID))
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      Button {
        Task { await markChannelRead(entry.channelID) }
      } label: {
        Label(L("Mark read"), systemImage: "checkmark.circle")
      }
      .tint(palette.contentAccent)
    }
    .contextMenu {
      Button {
        Task { await markChannelRead(entry.channelID) }
      } label: {
        Label(L("Mark read"), systemImage: "checkmark.circle")
      }
    }
  }

  private func load() async {
    guard api.isActive else { return }
    if summary == .null { loading = true }
    defer { loading = false }
    do {
      summary = try await api.get("/api/v1/messaging/channels/inbox/unread")
      error = nil
    } catch is CancellationError {
    } catch {
      self.error = chatFormRefusal(error, fallback: L("Something went wrong. Try again."))
    }
  }

  private func markChannelRead(_ channelID: String) async {
    guard busyChannels.insert(channelID).inserted, api.isActive else { return }
    defer { busyChannels.remove(channelID) }
    UISelectionFeedbackGenerator().selectionChanged()
    let snapshot = summary
    applyLocalChannelRemoval(channelID)
    do {
      _ = try await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", [
        "scope": "channel",
        "channelId": channelID,
      ])
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "triage"])
      await load()
    } catch {
      summary = snapshot
      self.error = chatFormRefusal(error, fallback: mailText("mail.actions.organiseFailed"))
    }
  }

  private func markAllRead() async {
    guard !markingAll, api.isActive else { return }
    markingAll = true
    defer { markingAll = false }
    UISelectionFeedbackGenerator().selectionChanged()
    let snapshot = summary
    var scopes: [[String: Any]] = []
    switch scope {
    case .project(let id):
      scopes = [["scope": "project", "projectId": id]]
    case .direct:
      scopes = [["scope": "direct"]]
    case .shared:
      scopes = [["scope": "shared"]]
    case .all:
      for proj in summary["projects"].items where proj["unreadCount"].count > 0 {
        scopes.append(["scope": "project", "projectId": proj["projectId"].text])
      }
      if summary["directUnreadTotal"].count > 0 { scopes.append(["scope": "direct"]) }
      if summary["sharedUnreadTotal"].count > 0 { scopes.append(["scope": "shared"]) }
    }
    for entry in visibleEntries { applyLocalChannelRemoval(entry.channelID) }
    do {
      for body in scopes {
        _ = try await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", body)
      }
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "triage"])
      await load()
    } catch {
      summary = snapshot
      self.error = chatFormRefusal(error, fallback: mailText("mail.actions.organiseFailed"))
    }
  }

  private func applyLocalChannelRemoval(_ channelID: String) {
    guard case .object(var obj) = summary else { return }
    let nextProjects: [ChatValue] = (obj["projects"]?.items ?? []).compactMap { proj in
      guard case .object(var p) = proj else { return nil }
      let chans = p["channels"]?.items ?? []
      let removed = chans.filter { $0["channelId"].text == channelID }.reduce(0) { $0 + $1["unreadCount"].count }
      let kept = chans.filter { $0["channelId"].text != channelID }
      let nextCount = max(0, (p["unreadCount"]?.count ?? 0) - removed)
      guard nextCount > 0, !kept.isEmpty else { return nil }
      p["channels"] = .array(kept)
      p["unreadCount"] = .number(Double(nextCount))
      return .object(p)
    }
    obj["projects"] = .array(nextProjects)
    let nextDirect = (obj["direct"]?.items ?? []).filter { $0["channelId"].text != channelID }
    obj["direct"] = .array(nextDirect)
    obj["directUnreadTotal"] = .number(Double(nextDirect.reduce(0) { $0 + $1["unreadCount"].count }))
    let nextShared = (obj["shared"]?.items ?? []).filter { $0["channelId"].text != channelID }
    obj["shared"] = .array(nextShared)
    obj["sharedUnreadTotal"] = .number(Double(nextShared.reduce(0) { $0 + $1["unreadCount"].count }))
    summary = .object(obj)
  }
}
