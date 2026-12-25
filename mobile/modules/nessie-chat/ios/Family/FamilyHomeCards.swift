import NessieFamilyUI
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

  private var limit: Int { FamilyHome.rowLimit(base.viewer.presentation) }

  private func list(_ kind: FamilyList.Kind) -> FamilyList? { base.lists.first { $0.kind == kind } }

  @ViewBuilder func card(_ card: FamilyHomeCard) -> some View {
    switch card {
    case .ask: FamilyAskCard(api: api, navigate: navigate)
    case .forYou:
      FamilyForYouCard(
        api: api, model: model, viewer: base.viewer, limit: limit, navigate: navigate)
    case .childHelpers: FamilyChildHelpersCard(api: api, model: model, navigate: navigate)
    case .jobs:
      if let list = list(.toDo) {
        FamilyJobsCard(
          api: api, model: model.toDo, list: list, viewer: base.viewer, limit: limit, navigate: navigate)
      }
    case .today: FamilyTodayCard(api: api, model: model, viewer: base.viewer, limit: limit, navigate: navigate)
    case .helperReplies: FamilyHelperRepliesCard(model: model, viewer: base.viewer, navigate: navigate)
    case .shopping, .toDo:
      if let list = list(card == .shopping ? .shopping : .toDo) {
        FamilyHomeListCard(
          api: api, model: card == .shopping ? model.shopping : model.toDo, list: list, viewer: base.viewer,
          navigate: navigate)
      }
    case .children: FamilyChildrenCard(model: model, jobs: model.toDo, colours: base.colours, navigate: navigate)
    case .addShopping:
      if let list = list(.shopping) {
        FamilyAddShoppingCard(api: api, model: model.shopping, list: list, navigate: navigate)
      }
    }
  }
}

/// Ask Nessie: one field. What is asked is said in the person's own chat with their Nessie, a
/// photo with it when they add one, and that chat opens with the answer arriving. An empty field
/// offers the microphone where the send button will be.
struct FamilyAskCard: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var text = ""
  @State private var busy = false
  @State private var failed = false
  @State private var picking = false
  @State private var picked: PhotosPickerItem?
  @State private var photo: FamilyPhotoFile?
  @State private var choosing = false
  @State private var shooting = false
  @State private var cameraRefused = false
  @State private var dictation: ChatDictation
  @Environment(\.scenePhase) private var scenePhase

  init(api: ChatAPI, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    _dictation = State(initialValue: ChatDictation(api: api))
  }

  private var line: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      FamField(
        familyText("home.ask.placeholder"), text: $text, label: familyText("home.ask.label"), icon: .sparkles,
        submit: .send, onSubmit: ask
      ) {
        FamRoundButton(.camera, label: familyText("home.ask.photo")) {
          if PhotoCamera.available { choosing = true } else { picking = true }
        }
        .disabled(busy)
        if dictation.active || (line.isEmpty && photo == nil) {
          ChatDictationButton(dictation: dictation) { text = chatDictatedText(text, $0) }.disabled(busy)
        } else {
          FamRoundButton(.arrowUp, label: familyText("home.ask.button"), tone: .action, action: ask).disabled(busy)
        }
      }
      if let photo {
        HStack(spacing: FamSpace.inner) {
          Text(familyText("home.ask.photoAdded", ["name": photo.name])).famText(.note, \.inkMuted).lineLimit(1)
          FamLink(familyText("home.ask.photoRemove")) { self.photo = nil }
        }
        .padding(.horizontal, FamSpace.pad)
      }
      ChatDictationNotice(dictation: dictation)
      if cameraRefused { FamilyRefusal(familyText("native.camera.denied")) }
      if failed { FamilyRefusal(familyText("home.ask.failed")) }
    }
    .chatDictationLifetime(dictation, phase: scenePhase)
    .confirmationDialog(familyText("home.ask.photo"), isPresented: $choosing) {
      Button(familyText("native.camera.take")) { shooting = true }
      Button(familyText("home.ask.photo")) { picking = true }
    }
    .photoCamera(isPresented: $shooting) { outcome in
      cameraRefused = outcome == .refused
      if let data = outcome.data { photo = FamilyPhotoFile.taken(data) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.ask")
    .photosPicker(isPresented: $picking, selection: $picked, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: picked) { _, selected in
      guard let selected else { return }
      picked = nil
      Task { @MainActor in photo = try? await FamilyPhotoFile(selected) }
    }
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

/// A child's helpers, each a tile one tap from its chat, and Nessie for anything else. Outside the
/// hours a parent set the tiles stay and say when helpers are back.
struct FamilyChildHelpersCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyHomeModel
  let navigate: (String) -> Void

  @Environment(\.famView) private var view
  @State private var opening: String?
  @State private var refusal: String?

  /// A young child's tile is the portrait and the name alone.
  private func job(_ words: String) -> String? { view == .young ? nil : words }

  var body: some View {
    FamSection(familyText("home.childHelpers.title")) {
      if let asleep = model.asleep {
        FamNotice(asleep, icon: .moon, tone: .info).padding(.bottom, 6)
      }
      FamilyLoad(phase: model.doors, retry: { Task { await model.readDoors(api) } }, content: { doors in
        FamHelperGrid {
          ForEach(doors) { door in
            FamHelperTile(
              door.helper.name, job: job(door.helper.job), portrait: door.helper.key.flatMap(FamilyArt.helper)
            ) { open(door) }
          }
          FamHelperTile(
            familyText("chat.nessie"), job: job(familyText("home.childHelpers.nessie")),
            portrait: FamilyArt.helper("nessie")
          ) { openNessie() }
        }
        .opacity(model.asleep == nil ? 1 : 0.6)
        .disabled(opening != nil)
      })
      if let refusal { FamilyRefusal(refusal) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.helpers")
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

/// From your helpers: the newest thing each helper said, one row a chat. A parent in a family with
/// no helper yet is offered one.
struct FamilyHelperRepliesCard: View {
  @ObservedObject var model: FamilyHomeModel
  let viewer: FamilyViewer
  let navigate: (String) -> Void

  var body: some View {
    if case .loaded(let replies) = model.replies, !replies.isEmpty || (model.noHelpers && viewer.parent) {
      FamSection(familyText("home.helpers.title")) {
        FamRows {
          ForEach(replies) { reply in
            FamRow(
              reply.helper.name, line: reply.text, action: { navigate(FamilyRoute.conversation(reply.channel)) },
              mark: { reply.helper.avatar(.md) }, trailing: { EmptyView() })
          }
        }
        if replies.isEmpty {
          FamLink(familyText("home.helpers.none")) { navigate(FamilyRoute.helpers + "?tab=add") }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.replies")
    }
  }
}

/// Children: a row a child with today's jobs and how their chats with helpers went. Only parents
/// see it.
struct FamilyChildrenCard: View {
  @ObservedObject var model: FamilyHomeModel
  /// The family's To do list, for each child's jobs.
  @ObservedObject var jobs: FamilyListModel
  let colours: [String: FamPersonColour]
  let navigate: (String) -> Void

  var body: some View {
    if case .loaded(let children) = model.children, !children.isEmpty {
      FamSection(familyText("home.children.title"), trailing: {
        Text(familyText("home.children.onlyParents")).famText(.note, \.inkMuted)
      }, content: {
        FamRows { ForEach(children) { row($0) } }
      })
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.children")
    }
  }

  private func row(_ child: FamilyHomeModel.Child) -> some View {
    let member = child.member
    let progress = FamilyHomeItems.jobs(open: jobs.open, ticked: jobs.ticked, person: member.userID, now: Date())
    return FamRow(member.firstName, line: child.line, lines: 2, mark: {
      FamDisc(
        FamPerson(
          id: member.userID, name: member.name, colour: colours[member.userID] ?? .family, picture: child.picture),
        size: .large)
    }, trailing: {
      if progress.total > 0 {
        Text(familyText(
          "home.children.jobs", ["done": String(progress.done), "total": String(progress.total)]))
          .famText(.note, \.inkMuted)
      }
      FamButton(familyText("home.children.read"), tone: .quiet, isCompact: true) {
        navigate(FamilyRoute.child(member.userID))
      }
      .accessibilityLabel(familyText("home.children.readNamed", ["name": member.firstName]))
    })
  }
}
