import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The pictures of an email that is written in a form, with the menu that adds to it.
struct ReachMedia: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  @Binding var words: String
  @State private var attachments = ReachAttachments()

  var body: some View {
    Group {
      ReachPictures(api: api, words: $words, editable: true)
      if attachments.busy && !attachments.adding { ProgressView() }
      if !attachments.problem.isEmpty && !attachments.adding {
        Text(attachments.problem).foregroundStyle(.red)
      }
      NessieMenu(items: attachments.menu) { Text(reachText("m.insert")) }
        .disabled(attachments.busy)
        .reachAttachments(attachments, api: api, words: $words)
    }
    .nessieAppearance(palette)
  }
}

/// Chooses the video or the document. The sheet around it inserts what is chosen.
struct ReachMediaForm: View {
  let api: ChatAPI
  let attachments: ReachAttachments
  let insert: (String?) -> Void
  @State private var choosingCover = false

  private var isVideo: Bool { attachments.kind == .video }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !attachments.problem.isEmpty {
        NessieNotice(attachments.problem, tone: .danger).nessiePageMargin()
      }
      if attachments.needsCover {
        NessieNotice(reachText("m.noVideoPicture"), tone: .info) {
          NessieLink(reachText("chooseCover")) { choosingCover = true }
        }
        .nessiePageMargin()
      }
      if isVideo {
        NessieSegmentedControl(
          reachText("m.source"),
          selection: Binding(get: { attachments.fromDocuments }, set: { attachments.use(documents: $0) }),
          options: [
            NessieOption(false, reachText("m.fromLink")), NessieOption(true, reachText("m.fromDocuments"))
          ])
          .nessiePageMargin()
      }
      if isVideo && !attachments.fromDocuments {
        NessieFormField(reachText("m.videoLink"), help: reachText("m.videoHelp")) {
          NessieTextField(
            "https://", text: Binding(get: { attachments.link }, set: { attachments.type(link: $0) }))
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        .nessiePageMargin()
      } else {
        ReachDocumentPicker(
          api: api, kind: attachments.kind, selected: attachments.selected, select: attachments.select)
      }
    }
    .disabled(attachments.busy)
    .fileImporter(isPresented: $choosingCover, allowedContentTypes: [.image, .movie]) { result in
      if case let .success(url) = result { Task { insert(await attachments.cover(url, api: api)) } }
    }
  }
}
