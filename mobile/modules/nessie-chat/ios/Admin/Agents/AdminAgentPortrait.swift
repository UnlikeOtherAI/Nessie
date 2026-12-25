import NessieUI
import PhotosUI
import SwiftUI

/// Picks a photo and frames it. What comes back is the finished picture as PNG bytes.
private struct AdminAgentPhotoPicking: ViewModifier {
  @Binding var picking: Bool
  let name: String
  let saving: Bool
  let problem: String?
  let unreadable: () -> Void
  let use: (Data) async -> Bool
  @State private var photo: PhotosPickerItem?
  @State private var cropping: PhotoToCrop?

  func body(content: Content) -> some View {
    content
      .photosPicker(isPresented: $picking, selection: $photo, matching: .images, preferredItemEncoding: .compatible)
      .onChange(of: photo) { _, selected in
        guard let selected else { return }
        photo = nil
        Task { @MainActor in
          guard let bytes = try? await selected.loadTransferable(type: Data.self),
            let image = AdminCrop.photo(bytes)
          else { return unreadable() }
          cropping = PhotoToCrop(photo: image)
        }
      }
      .sheet(item: $cropping) { chosen in
        PhotoCropSheet(
          photo: chosen.photo, name: name, words: words, saving: saving, problem: problem,
          onClose: { cropping = nil },
          use: { png in
            guard let png else { return }
            Task { @MainActor in
              if await use(png) { cropping = nil }
            }
          })
      }
  }

  private var words: PhotoCropWords {
    PhotoCropWords(
      title: adminText("agents.avatar.editTitle"), description: adminText("agents.avatar.cropDescription"),
      use: adminText("agents.avatar.useAvatar"), zoom: adminText("common.crop.zoom"),
      horizontal: adminText("settings.avatar.horizontal"), vertical: adminText("settings.avatar.vertical"))
  }
}

extension View {
  func adminAgentPhoto(
    _ picking: Binding<Bool>, name: String, saving: Bool, problem: String?, unreadable: @escaping () -> Void,
    use: @escaping (Data) async -> Bool
  ) -> some View {
    modifier(
      AdminAgentPhotoPicking(
        picking: picking, name: name, saving: saving, problem: problem, unreadable: unreadable, use: use))
  }
}

/// Stores a finished picture and returns what it is kept as.
func adminAgentUpload(_ session: AdminSession, _ png: Data) async throws -> String {
  try await session.api.upload(png, name: "agent-avatar.png", mime: "image/png").id
}

/// An agent's picture: draw one, bring one, or go back to its initials.
struct AdminAgentPortrait: View {
  private static let presets = [
    "friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk",
    "little-nessies",
  ]

  let session: AdminSession
  let agent: AdminAgentRecord
  /// What the picture should look like it does.
  let draft: AdminAgentDraft
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var prompt = ""
  @State private var preset = ""
  @State private var preview: ChatValue?
  @State private var picking = false
  @State private var removing = false

  private var busy: Bool { actions.busy != nil }
  private var shown: String { preview?["avatarAttachmentId"].text ?? agent.value["avatarAttachmentId"].text }

  var body: some View {
    AdminAgentPicture(session: session, attachment: shown) { image in
      NessieAvatar(name: agent.name, image: image, icon: .bot, size: .xxl, shape: .tile)
        .frame(maxWidth: .infinity)
    }
    AdminAgentProblem(actions: actions)
    if let preview { decide(preview) } else { draw }
  }

  @ViewBuilder private func decide(_ preview: ChatValue) -> some View {
    AdminAgentButton(adminText("agents.avatar.useThis"), variant: .primary, busy: busy) {
      let body: [String: Any] = [
        "avatarAttachmentId": preview["avatarAttachmentId"].text,
        "avatarBackgroundColor": preview["avatarBackgroundColor"].text,
      ]
      actions.run("use", session, fallback: adminText("agents.avatar.replaceFailed")) {
        try await session.patch(AdminAgentPath.agent(agent.id, "/avatar"), body)
        finish()
      }
    }
    AdminAgentButton(adminText("agents.avatar.discard"), enabled: !busy) {
      actions.clear()
      self.preview = nil
    }
  }

  @ViewBuilder private var draw: some View {
    AdminAgentLoad(
      session: session,
      path: AdminAgentPath.query(
        "/api/v1/workflows/settings/scoped",
        [("keys", "agentAvatar.style"), ("scope", "user"), ("teamId", session.viewer.teamID)]),
      quiet: true
    ) { style($0["data"]["settings"].items.first ?? .null) }
    AdminAgentField(adminText("agents.avatar.describe"), help: adminText("agents.avatar.costNote")) {
      NessieTextArea(adminText("agents.avatar.promptPlaceholder"), text: $prompt).disabled(busy)
    }
    let drawing = actions.busy == "generate"
    AdminAgentButton(
      drawing ? adminText("agents.avatar.generating") : adminText("agents.avatar.generate"), icon: .sparkles,
      variant: .primary, busy: drawing, enabled: !busy, action: generate)
    AdminAgentButton(adminText("agents.avatar.uploadImage"), icon: .upload, enabled: !busy) { picking = true }
      .adminAgentPhoto(
        $picking, name: agent.name, saving: busy, problem: actions.problem,
        unreadable: { actions.fail("photo", adminText("agents.avatar.chooseImage")) }, use: upload)
    if !agent.value["avatarAttachmentId"].text.isEmpty {
      AdminAgentButton(adminText("agents.avatar.removeImage"), icon: .trash, destructive: true, enabled: !busy) {
        removing = true
      }
      .nessieConfirm(
        adminText("agents.avatar.removeTitle"), isPresented: $removing,
        message: adminText("agents.avatar.removeWarning"), confirmTitle: adminText("agents.avatar.removeImage"),
        cancelTitle: adminText("common.cancel"), onConfirm: remove)
    }
  }

  private func name(_ preset: String) -> String { adminText("settings.portraits.styles." + preset + ".name") }

  /// The style in force, and the others for this one picture unless somebody fixed it.
  @ViewBuilder private func style(_ setting: ChatValue) -> some View {
    let stored = setting["value"]["preset"].text
    let current = stored.isEmpty ? Self.presets[0] : stored
    let locked = setting["canEdit"] == .flag(false)
    let words = ["style": name(current)]
    let usual: String = {
      switch setting["setAtScope"].text {
      case "user": return adminText("agents.avatar.ownStyleOption", words)
      case "organization": return adminText("agents.avatar.organisationStyleOption", words)
      default: return adminText("agents.avatar.teamStyleOption", words)
      }
    }()
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if locked {
        NessieSection { NessieValueRow(adminText("agents.avatar.style"), value: usual) }
      } else {
        AdminAgentField(adminText("agents.avatar.style")) {
          NessieSelect(
            usual, selection: $preset.adminAgentChoice(),
            options: [NessieOption("", usual)]
              + Self.presets.filter { $0 != current }.map { NessieOption($0, name($0)) })
        }
        .disabled(busy)
      }
      NessieSection {
        NessieListRow(
          adminText("agents.avatar.openTeamStyle"),
          subtitle: locked ? adminText("agents.avatar.lockedHelp") : adminText("agents.avatar.oneOffHelp"),
          leading: .icon(.appearance), accessory: .chevron
        ) { session.open("/admin/personal/appearance?tab=portraits") }
      }
    }
  }

  private func generate() {
    var body: [String: Any] = [
      "name": draft.name, "role": draft.role.agentTrimmed.isEmpty ? "assistant" : draft.role.agentTrimmed,
      "systemPrompt": draft.instructions,
    ]
    if !prompt.agentTrimmed.isEmpty { body["instructions"] = prompt.agentTrimmed }
    if !preset.isEmpty { body["style"] = ["preset": preset] }
    actions.run("generate", session, fallback: adminText("agents.avatar.generateFailed")) {
      preview = try await session.post(AdminAgentPath.agent(agent.id, "/avatar/generate"), body)
    }
  }

  private func upload(_ png: Data) async -> Bool {
    await withCheckedContinuation { done in
      guard !busy else { return done.resume(returning: false) }
      actions.run("upload", session, fallback: adminText("agents.avatar.saveFailed")) {
        do {
          let id = try await adminAgentUpload(session, png)
          try await session.patch(AdminAgentPath.agent(agent.id, "/avatar"), ["avatarAttachmentId": id])
        } catch {
          done.resume(returning: false)
          throw error
        }
        done.resume(returning: true)
        finish()
      }
    }
  }

  private func remove() {
    actions.run("remove", session, fallback: adminText("agents.avatar.removeFailed")) {
      try await session.patch(AdminAgentPath.agent(agent.id, "/avatar"), ["avatarAttachmentId": NSNull()])
      changed()
    }
  }

  private func finish() {
    changed()
    close()
  }
}
