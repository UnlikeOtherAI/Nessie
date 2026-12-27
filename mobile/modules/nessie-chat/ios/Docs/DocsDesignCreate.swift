import NessieUI
import PhotosUI
import SwiftUI

/// A new website or wireframe starts from what it is for. The designer is asked as the page is made, so the person
/// arrives at a page that is being drawn, as on the web (`DesignCreateDialog.tsx`).
struct DocsDesignCreate: ViewModifier {
  let api: ChatAPI
  @Binding var kind: DocsDesignKind?
  /// Where the page goes, asked for when it is made. Nil while the screen cannot add anything.
  let place: (() async throws -> DocsDesignPlace)?
  /// The page is made, and what became of asking for it.
  let created: (DocsStartedDesign) -> Void
  /// The sheet has gone from the screen, made or not.
  var dismissed: () -> Void = {}

  /// What the sheet was opened for last, while it goes away.
  @State private var last = DocsDesignKind.website
  @State private var brief = ""
  @State private var name = ""
  @State private var photos: [PhotosPickerItem] = []
  @State private var picking = false
  @State private var starting = false
  @State private var failed = false

  private static let ideas = ["cafe", "portfolio", "event", "product"]

  private var shown: DocsDesignKind { kind ?? last }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        docsText(shown.title), isPresented: Binding(get: { kind != nil }, set: { if !$0, !starting { kind = nil } }),
        size: .large,
        confirm: NessieSheetAction(
          docsText("design.start"), disabled: isBlank(brief) || starting, isLoading: starting
        ) {
          start(brief)
        }
      ) { form.onDisappear(perform: dismissed) }
      .onChange(of: kind) { _, next in
        guard let next else { return }
        last = next
        (brief, name, photos, failed) = ("", "", [], false)
      }
  }

  private var form: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if failed { NessieNotice(docsText("design.failed"), tone: .danger).nessiePageMargin() }
      if shown == .wireframe {
        Text(docsText("design.wireframe.about")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
      NessieFormField(docsText("design.brief"), help: docsText("design.briefHelp")) {
        NessieTextArea(docsText(shown.example), text: $brief, minLines: 5, maxLines: 12)
      }
      .nessiePageMargin()
      ideas
      // A wireframe says what a picture will be; it shows none.
      if shown == .website { pictures }
      NessieFormField(docsText("design.name")) {
        NessieTextField(docsText(shown.name), text: $name)
      }
      .nessiePageMargin()
      NessieButton(docsText("design.empty"), fullWidth: true) { start("") }
        .disabled(starting)
        .nessiePageMargin()
    }
    .photosPicker(
      isPresented: $picking, selection: $photos, maxSelectionCount: DocsDesignChats.mostPhotos, matching: .images,
      preferredItemEncoding: .compatible)
  }

  private var ideas: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      Text(docsText("design.ideas")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieChipStrip {
        ForEach(Self.ideas, id: \.self) { idea in
          NessieChip(docsText("design.ideas." + idea)) { brief = docsText("design.briefs." + idea) }
        }
      }
    }
  }

  private var pictures: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(docsText("design.photosHelp")) {
        NessieButton(docsText("design.photos"), icon: .image, fullWidth: true) { picking = true }
      }
      .nessiePageMargin()
      if !photos.isEmpty {
        NessieChipStrip {
          ForEach(Array(photos.enumerated()), id: \.offset) { index, _ in
            NessieChip(docsText("design.photo", ["number": String(index + 1)]), icon: .image, onRemove: {
              photos.remove(at: index)
            })
          }
        }
      }
    }
  }

  private func isBlank(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  private func start(_ words: String) {
    guard let kind, let place, !starting else { return }
    starting = true
    failed = false
    let wish = DocsDesignWish(
      kind: kind, brief: words.trimmingCharacters(in: .whitespacesAndNewlines),
      name: name.trimmingCharacters(in: .whitespacesAndNewlines), photos: kind == .website ? photos : [])
    Task {
      defer { starting = false }
      do {
        let started = try await DocsDesignChats.start(api, wish, in: try await place())
        self.kind = nil
        created(started)
      } catch {
        // The sheet keeps what was typed and says so above it.
        guard api.isActive else { return }
        failed = true
      }
    }
  }
}
