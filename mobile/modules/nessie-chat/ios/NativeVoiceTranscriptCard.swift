import SwiftUI

/// The verbatim call transcript, read in place. It is client-reported speech, so it is shown as plain
/// text: nothing in it is loaded or followed.
struct VoiceTranscriptDoorway: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let attachmentID: String
  let partial: Bool
  @State private var presented = false

  var body: some View {
    ChatCardLink(title: partial ? L("Partial transcript") : L("Full transcript")) { presented = true }
      .sheet(isPresented: $presented) {
        VoiceTranscriptSheet(api: api, attachmentID: attachmentID)
          .environment(\.colorScheme, palette.contentScheme)
          .presentationBackground(palette.surface)
      }
  }
}

private struct VoiceTranscriptSheet: View {
  private static let limit = 200_000

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let attachmentID: String
  @State private var text: String?
  @State private var truncated = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          if let text {
            Text(verbatim: text).foregroundStyle(palette.text).textSelection(.enabled)
            if truncated {
              Text(L("…truncated — this call was long enough that the rest is in the attached file."))
                .font(.caption).foregroundStyle(palette.textMuted)
            }
          } else if failed {
            Text(L("Could not load this card.")).foregroundStyle(palette.danger)
            ChatCardLink(title: L("Try again")) { attempt += 1 }
          } else {
            ProgressView().frame(maxWidth: .infinity)
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding()
      }
      .navigationTitle(L("Call transcript")).navigationBarTitleDisplayMode(.inline)
    }.task(id: attempt) { await load() }
  }

  @MainActor private func load() async {
    failed = false
    do {
      let data = try await api.bytes("/api/attachments/" + attachmentID)
      let whole = String(decoding: data, as: UTF8.self)
      truncated = whole.count > Self.limit
      text = String(whole.prefix(Self.limit))
    } catch where !Task.isCancelled { failed = true } catch {}
  }
}
