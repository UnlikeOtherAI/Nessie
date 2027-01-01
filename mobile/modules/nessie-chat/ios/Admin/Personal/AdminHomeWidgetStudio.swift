import NessieUI
import SwiftUI

/// Where a widget is made: it stands above, and below it the person says what they want in their own words.
struct AdminHomeWidgetStudio: View {
  let session: AdminSession
  @StateObject var studio: HomeWidgetStudio
  let close: () -> Void
  @State private var size = HomeWidgetSize.small
  @State private var problem: String?
  @State private var isLeaving = false
  @State private var isDeleting = false
  private static let end = "end"

  init(session: AdminSession, studio: @autoclosure @escaping () -> HomeWidgetStudio, close: @escaping () -> Void) {
    self.session = session
    _studio = StateObject(wrappedValue: studio())
    self.close = close
  }

  var body: some View {
    NessieSheetScaffold(
      studio.design?.name ?? adminText("homeWidgets.studio.new"), scrolls: false,
      confirm: NessieSheetAction(
        adminText("homeWidgets.studio.save"), disabled: !studio.isChanged || studio.isWorking, action: save),
      onClose: leave
    ) {
      GeometryReader { room in
        VStack(spacing: NessieSpace.s0) {
          if let design = studio.design { face(design, most: room.size.height * 0.45) }
          conversation
          composer
        }
      }
    }
    .interactiveDismissDisabled(studio.isChanged || studio.isWorking)
    .task { await studio.readValues() }
    .onDisappear { studio.stop() }
    .nessieConfirm(
      adminText("homeWidgets.studio.leave"), isPresented: $isLeaving,
      message: adminText("homeWidgets.studio.leaveDetail"), confirmTitle: adminText("homeWidgets.studio.discard"),
      cancelTitle: adminText("homeWidgets.studio.stay"), onConfirm: close)
    .nessieConfirm(
      adminText("homeWidgets.studio.deleteAsk"), isPresented: $isDeleting,
      message: adminText("homeWidgets.studio.deleteDetail"), confirmTitle: adminText("homeWidgets.studio.delete"),
      cancelTitle: adminText("homeWidgets.studio.stay"), onConfirm: delete)
  }

  private var sizes: [HomeWidgetSize] {
    UIDevice.current.userInterfaceIdiom == .pad ? HomeWidgetSize.allCases : [.small, .medium, .large]
  }

  private func face(_ design: HomeWidgetDesign, most: CGFloat) -> some View {
    VStack(spacing: NessieSpace.s12) {
      HomeWidgetPreview(
        design: design, content: studio.content ?? design.sample, picture: studio.picture, size: size
      )
      .frame(maxHeight: min(max(110, most), size.room.height * HomeWidgetPreview.growth))
      NessieSegmentedControl(
        adminText("homeWidgets.studio.size"), selection: $size,
        options: sizes.map { NessieOption($0, adminText("homeWidgets.size." + $0.rawValue)) })
    }
    .nessiePageMargin()
    .padding(.vertical, NessieSpace.s12)
  }

  private var conversation: some View {
    ScrollViewReader { scroll in
      ScrollView {
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          if studio.messages.isEmpty { opening }
          ForEach(Array(studio.messages.enumerated()), id: \.offset) { _, message in
            row(message.mine ? person : adminText("homeWidgets.studio.designer"), message.words, mine: message.mine)
          }
          if let activity = studio.activity {
            NessieSpinner(adminText("homeWidgets.activity." + activity.rawValue))
          }
          if studio.outOfCredits {
            AdminAgentCredits(session: session)
          } else if studio.failed {
            NessieNotice(adminText("homeWidgets.studio.failed"), tone: .danger).nessiePageMargin()
          }
          AdminPersonalProblem(message: problem)
          if studio.record != nil, !studio.isWorking {
            NessieButton(adminText("homeWidgets.studio.delete"), icon: .trash, destructive: true) { isDeleting = true }
              .nessiePageMargin()
          }
          Color.clear.frame(height: 1).id(Self.end)
        }
        .padding(.vertical, NessieSpace.s8)
      }
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: studio.messages) { scroll.scrollTo(Self.end, anchor: .bottom) }
      .onChange(of: studio.activity) { scroll.scrollTo(Self.end, anchor: .bottom) }
    }
  }

  @ViewBuilder private var opening: some View {
    AdminPersonalHint(
      text: adminText(studio.design == nil ? "homeWidgets.studio.introNew" : "homeWidgets.studio.introChange"))
    if studio.design == nil {
      NessieSection(adminText("homeWidgets.studio.examples")) {
        ForEach(["morning", "sales", "focus"], id: \.self) { example in
          let words = adminText("homeWidgets.example." + example)
          NessieListRow(words) { studio.input = words }
        }
      }
    }
  }

  private var composer: some View {
    VStack(spacing: NessieSpace.s8) {
      NessieComposer(
        text: $studio.input,
        placeholder: adminText(studio.design == nil ? "homeWidgets.studio.describe" : "homeWidgets.studio.change"),
        isBusy: studio.isWorking
      ) { studio.send() }
      if studio.isWorking {
        NessieButton(adminText("homeWidgets.studio.stop"), icon: .stop, size: .compact) { studio.stop() }
      }
    }
    .nessiePageMargin()
    .padding(.bottom, NessieSpace.s8)
  }

  private var person: String {
    session.viewer.displayName.isEmpty ? adminText("common.unknownUser") : session.viewer.displayName
  }

  private func row(_ author: String, _ words: String, mine: Bool) -> some View {
    NessieMessageRow(
      author: author, time: "", avatar: NessieAvatar(name: author, icon: mine ? nil : .sparkles, size: .sm)
    ) { AdminAgentRichText(words: words) }
  }

  private func leave() {
    // An idea nobody touched has nothing to lose.
    if studio.isWorking || (studio.isChanged && !studio.messages.isEmpty) { isLeaving = true } else { close() }
  }

  private func save() {
    attempt { try studio.save(team: session.viewer.teamName) }
  }

  private func delete() {
    guard let record = studio.record else { return }
    attempt { try HomeWidgetLibrary.shared.remove(record) }
  }

  private func attempt(_ change: () throws -> Void) {
    do {
      try change()
      close()
    } catch {
      problem = error.localizedDescription
    }
  }
}
