import NessieUI
import PhotosUI
import SwiftUI

/// Ask Nessie: type it or add a photo, then Ask. It opens the person's own chat with their
/// assistant and sends what they wrote as their own message; with nothing typed it only opens it.
struct FamilyHomeAsk: View {
  let screen: FamilyScreen

  @State private var draft = ""
  @State private var picking = false
  @State private var picked: PhotosPickerItem?
  @State private var shooting = false
  @State private var photo: FamilyPhotoFile?
  @State private var busy = false
  @State private var failed = false
  @State private var cameraProblem = false

  @State private var dictation: ChatDictation
  @Environment(\.scenePhase) private var scenePhase

  init(screen: FamilyScreen) {
    self.screen = screen
    _dictation = State(initialValue: ChatDictation(api: screen.api))
  }

  private var api: ChatAPI { screen.api }

  var body: some View {
    NessieSection {
      NessieRowLayout {
        NessieIcon(.sparkles, role: .inkSubtle)
      } content: {
        NessieTextField(familyHomeText("home.ask.placeholder"), text: $draft)
          .submitLabel(.send)
          .onSubmit(ask)
          .accessibilityLabel(familyHomeText("home.ask.label"))
      } trailing: {
        // The library, and the camera when the device has one: the two ways the web's one file control offers.
        HStack(spacing: NessieSpace.s4) {
          ChatDictationButton(dictation: dictation) { words in draft = chatDictatedText(draft, words) }
            .disabled(busy)
          NessieIconButton(.image, label: familyHomeText("home.ask.photo"), variant: .plain, size: .compact) {
            picking = true
          }
          .disabled(busy)
          if PhotoCamera.available {
            NessieIconButton(.camera, label: familyText("native.camera.take"), variant: .plain, size: .compact) {
              shooting = true
            }
            .disabled(busy)
          }
        }
      }
      ChatDictationNotice(dictation: dictation)
      if let photo {
        NessieNotice(familyHomeText("home.ask.photoAdded", ["name": photo.name])) {
          NessieLink(familyHomeText("home.ask.photoRemove")) { self.photo = nil }
        }
        .nessiePageMargin()
      }
      NessieButton(
        familyHomeText("home.ask.button"), variant: .primary, fullWidth: true, isLoading: busy, action: ask
      )
      .disabled(busy)
      .nessiePageMargin()
      if cameraProblem {
        FamilyRefusalLine(text: familyText("native.camera.denied"))
      } else if failed {
        FamilyRefusalLine(text: familyHomeText("home.ask.failed"))
      }
    }
    .chatDictationLifetime(dictation, phase: scenePhase)
    .photosPicker(isPresented: $picking, selection: $picked, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: picked) { _, selected in
      guard let selected else { return }
      picked = nil
      cameraProblem = false
      Task { await read(selected) }
    }
    .photoCamera(isPresented: $shooting) { outcome in
      failed = false
      cameraProblem = outcome == .refused
      if let data = outcome.data { photo = FamilyPhotoFile.taken(data) }
    }
    .onChange(of: draft) { _, value in
      if value.count > 4000 { draft = String(value.prefix(4000)) }
    }
  }

  @MainActor private func read(_ item: PhotosPickerItem) async {
    do {
      guard let file = try await FamilyPhotoFile(item) else {
        failed = true
        return
      }
      photo = file
      failed = false
    } catch {
      failed = true
    }
  }

  private func ask() {
    guard !busy else { return }
    let content = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    let attached = photo
    busy = true
    failed = false
    Task { @MainActor in
      defer { busy = false }
      do {
        let channel: String
        if content.isEmpty && attached == nil {
          channel = try await FamilyAssistant.chat(api).id
        } else {
          var files: [String] = []
          if let attached {
            files = [try await api.upload(attached.bytes, name: attached.name, mime: attached.mime).id]
          }
          channel = try await FamilyAssistant.send(
            content.isEmpty ? familyHomeText("home.ask.photoLine") : content, attachments: files, api: api)
        }
        guard !Task.isCancelled, api.isActive else { return }
        draft = ""
        photo = nil
        screen.navigate(FamilyRoute.conversation(channel))
      } catch {
        failed = !Task.isCancelled && api.isActive
      }
    }
  }
}
