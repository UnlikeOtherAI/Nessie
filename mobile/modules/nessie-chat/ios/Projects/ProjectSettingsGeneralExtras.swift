import NessieUI
import OSLog
import PhotosUI
import SwiftUI

/// The project's picture: an emoji or a photo, never both.
struct ProjectPictureSetting: View {
  @ObservedObject var writer: ProjectWriter
  let project: ChatValue
  let canModify: Bool

  @State private var emoji = ""
  @State private var photo: PhotosPickerItem?
  @State private var cropping: PhotoToCrop?
  @State private var problem: String?
  @State private var picture: Image?

  private var typed: String { emoji.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var hasPhoto: Bool { !project["avatarAttachmentId"].text.isEmpty }

  var body: some View {
    if hasPhoto {
      NessieAvatar(name: project["name"].text, image: picture, icon: .folder, size: .xl, shape: .tile)
        .nessiePageMargin()
        .task(id: project["avatarAttachmentId"].text) {
          picture = await projectsPictures(api: writer.api, projects: [project])[project.id]
        }
    }
    NessieFormField(projectsText("projectSettings.picture"), help: projectsText("editDialog.photoHint")) {
      NessieTextField(projectsText("projectSettings.chooseEmoji"), text: $emoji)
        .disabled(!canModify)
    }
    .nessiePageMargin()
    .task(id: project["avatarEmoji"].text) { emoji = project["avatarEmoji"].text }
    if canModify {
      NessieButton(projectsText("common.save"), variant: .secondary, fullWidth: true, isLoading: writer.busy) {
        Task { await save(["avatarEmoji": typed.isEmpty ? NSNull() : typed]) }
      }
      .disabled(typed == project["avatarEmoji"].text)
      .nessiePageMargin()
      NessieSection {
        PhotosPicker(selection: $photo, matching: .images, preferredItemEncoding: .compatible) {
          NessieRowLayout {
            NessieIcon(.image, size: .md, role: .accent)
          } content: {
            Text(projectsText(hasPhoto ? "editDialog.replacePhoto" : "editDialog.uploadPhoto"))
              .nessieText(.body, .ink)
          } trailing: {
            EmptyView()
          }
        }
        .disabled(writer.busy)
        if hasPhoto {
          NessieListRow(projectsText("common.remove"), leading: .icon(.trash, tone: .danger), destructive: true) {
            Task { await save(["avatarAttachmentId": NSNull()]) }
          }
        }
      }
      .onChange(of: photo) { _, selected in
        guard let selected else { return }
        photo = nil
        Task { await open(selected) }
      }
      .sheet(item: $cropping) { chosen in
        PhotoCropSheet(
          photo: chosen.photo, name: project["name"].text, words: .projectPicture, saving: writer.busy,
          problem: problem, onClose: { cropping = nil },
          use: { png in Task { await upload(png) } })
      }
    }
  }

  private func save(_ body: [String: Any]) async {
    await writer.change(projectsText("projectSettings.changeRefusal.generic"), refusal: projectChangeRefusal) {
      _ = try await writer.api.get(writer.path, "PATCH", body)
    }
  }

  /// The photo to frame before it is saved, as the web's cropper asks.
  private func open(_ selected: PhotosPickerItem) async {
    problem = nil
    do {
      if let bytes = try await selected.loadTransferable(type: Data.self), let image = AdminCrop.photo(bytes) {
        cropping = PhotoToCrop(photo: image)
        return
      }
      ProjectWriter.log.notice("A chosen project photo is not a picture.")
    } catch {
      ProjectWriter.log.notice("A project photo was not read: \(error.localizedDescription, privacy: .public)")
    }
    writer.toast = NessieToast(projectsText("editDialog.uploadFailed"))
  }

  private func upload(_ png: Data?) async {
    let failure = projectsText("editDialog.uploadFailed")
    problem = nil
    let saved = await writer.change(failure) {
      guard let png else { throw ChatFailure(message: failure) }
      let uploaded = try await writer.api.upload(png, name: "project-avatar.png", mime: "image/png")
      _ = try await writer.api.get(
        writer.path, "PATCH", ["avatarAttachmentId": uploaded.id, "avatarEmoji": NSNull()])
    }
    if saved { cropping = nil } else { problem = failure }
  }
}

extension PhotoCropWords {
  fileprivate static var projectPicture: PhotoCropWords {
    PhotoCropWords(
      title: projectsText("editDialog.cropperTitle"), description: projectsText("editDialog.cropperDescription"),
      use: projectsText("editDialog.usePhoto"), zoom: projectsText("crop.zoom"),
      horizontal: projectsText("crop.horizontal"), vertical: projectsText("crop.vertical"))
  }
}

/// The project as a tab of this person's own, in this team. It needs no right to change the project.
struct ProjectShortcutSetting: View {
  @ObservedObject var writer: ProjectWriter

  /// The sections a person who never chose an order has, in the web's order.
  private static let defaults = ["channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search"]

  @State private var order: [String]?
  @State private var failed = false

  private var entry: String { "project:" + writer.projectID }

  var body: some View {
    let ids = order ?? []
    let checked = ids.contains(entry)
    let full = !checked && ids.count >= 80
    NessieSection(footer: failed ? projectsText("projectSettings.navigationShortcutError") : nil) {
      NessieSwitchRow(
        projectsText("projectSettings.navigationShortcut"),
        isOn: Binding(get: { checked }, set: { on in Task { await set(on) } }),
        lockedReason: order == nil ? "" : full ? projectsText("projectSettings.navigationShortcutLimit") : nil)
    }
    .task { await read() }
  }

  private func read() async {
    guard let me = await writer.read("/api/auth/me") else { return }
    let saved = me["user"]["preferences"]["navigationSections"][writer.api.teamID]
    order = saved == .null ? Self.defaults : saved.items.map(\.text)
  }

  private func set(_ on: Bool) async {
    guard let held = order else { return }
    let rest = held.filter { $0 != entry }
    let next = on ? Array(rest.prefix(2)) + [entry] + Array(rest.dropFirst(2)) : rest
    order = next
    do {
      _ = try await writer.api.get(
        "/api/auth/me/navigation-sections", "PATCH", ["teamId": writer.api.teamID, "order": next])
      failed = false
    } catch {
      ProjectWriter.log.notice("A shortcut was not saved: \(error.localizedDescription, privacy: .public)")
      order = held
      failed = true
    }
  }
}

/// Whether the Overview points out missing software tooling, and the checks marked "Not needed".
struct ProjectQualitySetting: View {
  @ObservedObject var writer: ProjectWriter
  let canModify: Bool

  @State private var data: ChatValue?

  private var path: String { writer.path + "/quality-readiness" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let data {
        let dismissed = data["checks"].items.filter { $0["status"].text == "dismissed" }
        NessieSection {
          NessieSwitchRow(
            projectsText("qualityReadiness.settingsLabel"),
            detail: projectsText("qualityReadiness.settingsDescription"),
            isOn: Binding(
              get: { data["isSoftwareProject"].yes },
              set: { on in Task { await update(on ? ["enabled": true, "hidden": false] : ["hidden": true]) } }),
            isBusy: writer.busy, lockedReason: canModify ? nil : projectsText("projectSettings.permission"))
        }
        if !dismissed.isEmpty {
          NessieSection(projectsText("qualityReadiness.dismissedHeading")) {
            ForEach(dismissed, id: \.self) { check in
              NessieListRow(
                projectsText("qualityReadiness.items." + check["id"].text + ".title"),
                meta: canModify ? projectsText("qualityReadiness.restore") : nil,
                action: canModify ? { Task { await update(["restoreCheckId": check["id"].text]) } } : nil)
            }
          }
        }
      } else {
        LoadStandIn()
      }
    }
    .task(id: writer.revision) { if let read = await writer.read(path) { data = read } }
  }

  private func update(_ body: [String: Any]) async {
    await writer.change(projectsText("qualityReadiness.updateFailed")) {
      _ = try await writer.api.get(path, "PUT", body)
    }
  }
}
