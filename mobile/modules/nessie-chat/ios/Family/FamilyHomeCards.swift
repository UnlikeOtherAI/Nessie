import NessieUI
import PhotosUI
import SwiftUI

/// Home's cards. Each is its own view over what `FamilyHomeModel` read for it, so a card that
/// is still reading, or failed, never holds up the others.
@MainActor
struct FamilyHomeCards {
  let api: ChatAPI
  let model: FamilyHomeModel
  let base: FamilyHomeModel.Base
  let navigate: (String) -> Void
  let changed: () -> Void

  private var limit: Int { FamilyHome.rowLimit(base.viewer.presentation) }

  @ViewBuilder func card(_ card: FamilyHomeCard) -> some View {
    switch card {
    case .ask: FamilyAskCard(api: api, navigate: navigate)
    case .forYou:
      FamilyForYouCard(
        api: api, model: model, viewer: base.viewer, limit: limit, navigate: navigate, changed: changed)
    case .childHelpers:
      FamilyChildHelpersCard(api: api, model: model, young: base.viewer.presentation == .young, navigate: navigate)
    case .jobs: FamilyJobsCard(api: api, list: model.toDo, viewer: base.viewer, limit: limit)
    case .today: FamilyTodayCard(model: model, viewer: base.viewer, limit: limit, navigate: navigate)
    case .helperReplies: FamilyHelperRepliesCard(model: model, navigate: navigate)
    case .shopping:
      if let list = base.lists.first(where: { $0.kind == .shopping }) {
        FamilyHomeListCard(api: api, model: model.shopping, list: list, viewer: base.viewer, navigate: navigate)
      }
    case .toDo:
      if let list = base.lists.first(where: { $0.kind == .toDo }) {
        FamilyHomeListCard(api: api, model: model.toDo, list: list, viewer: base.viewer, navigate: navigate)
      }
    case .children: FamilyChildrenCard(model: model, navigate: navigate)
    case .addShopping:
      if base.lists.contains(where: { $0.kind == .shopping }) {
        FamilyAddShoppingCard(api: api, model: model.shopping)
      }
    }
  }
}

/// Ask Nessie: one field. What is asked is said in the person's own chat with their Nessie, a
/// photo with it when they add one, and that chat opens with the answer arriving.
struct FamilyAskCard: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var text = ""
  @State private var busy = false
  @State private var failed = false
  @State private var picking = false
  @State private var picked: PhotosPickerItem?
  @State private var photo: FamilyPhotoFile?

  private var line: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSection {
      NessieRowLayout {
        FamilyHelpers.nessie(.sm)
      } content: {
        NessieTextField(familyText("home.ask.placeholder"), text: $text)
          .submitLabel(.send)
          .onSubmit(ask)
          .accessibilityLabel(familyText("home.ask.label"))
      } trailing: {
        NessieIconButton(.arrowUp, label: familyText("home.ask.button"), variant: .filled, size: .compact, action: ask)
          .disabled(busy || (line.isEmpty && photo == nil))
      }
      if let photo {
        NessieAttachmentPill(
          name: familyText("home.ask.photoAdded", ["name": photo.name]), icon: .image, onRemove: { self.photo = nil }
        )
        .nessiePageMargin()
      } else {
        NessieButton(familyText("home.ask.photo"), icon: .camera, variant: .plain, size: .compact) { picking = true }
          .nessiePageMargin()
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.ask")
    .photosPicker(isPresented: $picking, selection: $picked, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: picked) { _, selected in
      guard let selected else { return }
      picked = nil
      Task { @MainActor in photo = try? await FamilyPhotoFile(selected) }
    }
    if failed { FamilyRefusalLine(text: familyText("home.ask.failed")) }
  }

  private func ask() {
    let asked = line
    let sent = photo
    guard !busy, !asked.isEmpty || sent != nil else { return }
    busy = true
    failed = false
    Task { @MainActor in
      defer { busy = false }
      do {
        let channel = try await FamilyHelpers.assistantChat(api)
        let thread = channel["defaultThreadId"].text
        guard !channel.id.isEmpty, !thread.isEmpty else { throw ChatFailure(message: "") }
        var attachments: [String] = []
        if let sent {
          attachments = [try await api.upload(sent.bytes, name: sent.name, mime: sent.mime).id]
        }
        try await FamilyHelpers.say(
          asked.isEmpty ? familyText("home.ask.photoLine") : asked, attachments: attachments, thread: thread, api)
        guard api.isActive else { return }
        text = ""
        photo = nil
        navigate(FamilyRoute.conversation(channel.id))
      } catch {
        guard api.isActive else { return }
        failed = true
      }
    }
  }
}

/// For you: what waits on this person and nothing else. That parents set rules for helpers, the
/// setup steps still to do, and each unread alert with its one action. With nothing waiting the
/// card is not there.
struct FamilyForYouCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyHomeModel
  let viewer: FamilyViewer
  let limit: Int
  let navigate: (String) -> Void
  let changed: () -> Void

  @State private var all = false
  @State private var refusal: String?

  private var waiting: [ChatValue] {
    if case .loaded(let alerts) = model.alerts { return alerts.filter { $0["readAt"].text.isEmpty } }
    return []
  }

  private var failed: Bool {
    if case .failed = model.alerts { return true }
    return false
  }

  var body: some View {
    let waiting = self.waiting
    let fixed = (model.setupWaiting ? 1 : 0) + (model.rulesNotice ? 1 : 0)
    if model.rulesNotice {
      NessieNotice(familyText("home.rules.line"), tone: .info) {
        NessieButton(familyText("home.rules.dismiss"), size: .compact) { dismissRules() }
      }
      .nessiePageMargin()
    }
    if model.setupWaiting {
      NessieNotice(familyText("home.forYou.setup"), tone: .info) {
        NessieButton(familyText("home.forYou.finish"), variant: .primary, size: .compact) {
          navigate(FamilyRoute.setup)
        }
      }
      .nessiePageMargin()
    }
    if failed || !waiting.isEmpty {
      let shown = all ? waiting : Array(waiting.prefix(max(1, limit - fixed)))
      NessieSection(familyText("home.forYou.title")) {
        if failed {
          NessieErrorState(familyText("home.card.failed"), layout: .inline) {
            Task { await model.readForYou(api, viewer: viewer) }
          }
        }
        ForEach(shown, id: \.id) { alert in
          NessieListRow(
            describe(alert), subtitle: when(alert), leading: .dot(.accent), accessory: .chevron, titleLines: 3
          ) { open(alert) }
        }
        if waiting.count > shown.count {
          NessieLink(familyCount("home.forYou.more", waiting.count - shown.count)) { all = true }
            .nessiePageMargin()
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.forYou")
    }
    if let refusal { FamilyRefusalLine(text: refusal) }
  }

  /// A family has jobs, not assigned work: its own words for the two alerts about them.
  private func describe(_ alert: ChatValue) -> String {
    switch alert["kind"].text {
    case "task_assigned":
      let name = alert["actorDisplayName"].text
      return name.isEmpty ? familyText("home.forYou.job") : familyText("home.forYou.jobFrom", ["name": name])
    case "task_due" where !alert["taskId"].text.isEmpty: return familyText("home.forYou.jobDue")
    default: return ChatAlertsView.describe(alert)
    }
  }

  private func when(_ alert: ChatValue) -> String? {
    FamilyDay.instant(alert["createdAt"].text).map {
      $0.formatted(.relative(presentation: .named).locale(chatLocale()))
    }
  }

  private func open(_ alert: ChatValue) {
    refusal = nil
    Task { @MainActor in
      do {
        try await api.get("/api/v1/messaging/alerts/read", "POST", ["ids": [alert.id]])
        guard api.isActive else { return }
        if case .loaded(let alerts) = model.alerts { model.alerts = .loaded(alerts.filter { $0.id != alert.id }) }
        changed()
      } catch {
        guard api.isActive else { return }
        refusal = familyText("home.forYou.readFailed")
      }
    }
    if let work = ChatAlertRoute.destination(alert), let family = FamilyAddresses.family(work) {
      navigate(family)
    }
  }

  private func dismissRules() {
    model.rulesNotice = false
    Task {
      let read = try? await FamilySettings.read(api, ["person.dismissedNotices"])
      let known = (read?["person.dismissedNotices"] ?? .null)["notices"].items.map(\.text)
        .filter { $0 != FamilyHome.rulesNotice }
      let kept = Array((known + [FamilyHome.rulesNotice]).suffix(32))
      try? await FamilySettings.write(api, "person.dismissedNotices", ["notices": kept])
    }
  }
}

/// A child's helpers, each one tap from its chat, and Nessie for anything else.
struct FamilyChildHelpersCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyHomeModel
  /// A young child's rows are larger.
  let young: Bool
  let navigate: (String) -> Void

  @State private var opening: String?
  @State private var refusal: String?

  var body: some View {
    NessieSection(familyText("home.childHelpers.title"), footer: model.asleep) {
      NessieLoadState(model.doors, skeleton: .list, retry: { Task { await model.readDoors(api) } }, content: { doors in
        ForEach(doors) { door in
          NessieListRow(
            door.helper.name, subtitle: door.helper.job, leading: .avatar(door.helper.avatar(young ? .xl : .lg)),
            accessory: .chevron
          ) { open(door) }
          .disabled(opening != nil)
        }
        NessieListRow(
          familyText("chat.nessie"), subtitle: familyText("home.childHelpers.nessie"),
          leading: .avatar(FamilyHelpers.nessie(young ? .xl : .lg)), accessory: .chevron
        ) { openNessie() }
        .disabled(opening != nil)
      })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.helpers")
    if let refusal { FamilyRefusalLine(text: refusal) }
  }

  private func open(_ door: FamilyHomeModel.Door) {
    if let channel = door.channel { return navigate(FamilyRoute.conversation(channel)) }
    start(door.helper.name) { try await FamilyHelpers.chat(with: door.helper.id, api) }
  }

  private func openNessie() {
    start(familyText("chat.nessie")) { try await FamilyHelpers.assistantChat(api).id }
  }

  private func start(_ name: String, _ find: @escaping () async throws -> String) {
    opening = name
    refusal = nil
    Task { @MainActor in
      defer { opening = nil }
      let channel = (try? await find()) ?? ""
      guard api.isActive else { return }
      if channel.isEmpty {
        refusal = familyText("home.childHelpers.failed", ["name": name])
      } else {
        navigate(FamilyRoute.conversation(channel))
      }
    }
  }
}

/// From your helpers: the newest thing each helper said, one row a chat. A family with no helper
/// yet is offered one.
struct FamilyHelperRepliesCard: View {
  @ObservedObject var model: FamilyHomeModel
  let navigate: (String) -> Void

  var body: some View {
    if case .loaded(let replies) = model.replies, !replies.isEmpty || model.noHelpers {
      NessieSection(familyText("home.helpers.title")) {
        ForEach(replies) { reply in
          NessieListRow(
            reply.helper.name, subtitle: reply.text, leading: .avatar(reply.helper.avatar()), accessory: .chevron,
            titleLines: 1, subtitleLines: 2
          ) { navigate(FamilyRoute.conversation(reply.channel)) }
        }
        if replies.isEmpty {
          NessieListRow(
            familyText("home.helpers.none"), leading: .icon(.sparkles, tone: .accent), accessory: .chevron,
            titleLines: 3
          ) { navigate(FamilyRoute.helpers + "?tab=add") }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.replies")
    }
  }
}

/// Children: a row a child with how their chats with helpers went today. Only parents see it.
struct FamilyChildrenCard: View {
  @ObservedObject var model: FamilyHomeModel
  let navigate: (String) -> Void

  var body: some View {
    if case .loaded(let children) = model.children, !children.isEmpty {
      NessieSection(familyText("home.children.title"), footer: familyText("home.children.onlyParents")) {
        ForEach(children) { child in
          NessieListRow(
            child.member.firstName, subtitle: child.line, leading: .avatar(child.member.avatar),
            accessory: .chevron
          ) { navigate(FamilyRoute.child(child.member.userID)) }
          .accessibilityHint(familyText("home.children.readNamed", ["name": child.member.firstName]))
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.children")
    }
  }
}
