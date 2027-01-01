import NessieUI
import SwiftUI

/// Settings › Home Screen widgets (docs/standards/home-widgets.md): the widgets this person made in this team, ideas
/// to start from, and how one gets onto the Home Screen, which iOS lets only its owner do.
struct AdminHomeWidgetsScreen: View {
  let session: AdminSession
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var library = HomeWidgetLibrary.shared
  @State private var ideas: [Idea] = []
  @State private var ideasFailed = false
  @State private var attempt = 0
  @State private var opened: Opened?

  private struct Idea: Identifiable {
    let id: String
    let design: HomeWidgetDesign
  }

  private enum Opened: Identifiable {
    case blank
    case idea(String, HomeWidgetDesign)
    case own(HomeWidgetRecord)

    var id: String {
      switch self {
      case .blank: return "blank"
      case .idea(let key, _): return key
      case .own(let record): return record.id
      }
    }
  }

  private var language: String { palette.values["language"] ?? "en-GB" }

  var body: some View {
    let own = library.widgets(of: session.api)
    AdminScreen(title: adminText("homeWidgets.title"), path: session.route.path) {
      AdminPersonalHint(text: adminText("homeWidgets.intro"))
      NessieButton(adminText("homeWidgets.describe"), icon: .sparkles, variant: .primary, fullWidth: true) {
        opened = .blank
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: library.problem.map { adminText("homeWidgets.notConnected", ["reason": $0]) })
      if !own.isEmpty {
        NessieSection(adminText("homeWidgets.yours"), footer: cloudWords, style: .plain) {
          HomeWidgetGrid {
            ForEach(own) { record in
              if let design = record.design {
                HomeWidgetTile(
                  api: session.api, design: design, picture: library.picture(of: record),
                  content: library.content(of: record)
                ) { opened = .own(record) }
              }
            }
          }
        }
        NessieSection(adminText("homeWidgets.add.title")) {
          ForEach(["hold", "find", "choose", "resize"], id: \.self) { step in
            NessieListRow(adminText("homeWidgets.add." + step))
          }
        }
      }
      NessieSection(
        adminText("homeWidgets.ideas"), footer: adminText("homeWidgets.ideasDetail"), style: .plain
      ) {
        if ideasFailed {
          NessieErrorState(adminText("homeWidgets.ideasFailed"), layout: .inline) { attempt += 1 }
        } else if ideas.isEmpty {
          NessieSpinner()
        } else {
          HomeWidgetGrid {
            ForEach(ideas) { idea in
              HomeWidgetTile(api: session.api, design: idea.design, picture: nil, content: nil) {
                opened = .idea(idea.id, idea.design)
              }
            }
          }
        }
      }
    }
    .task(id: "\(language) \(attempt)") { await readIdeas() }
    .sheet(item: $opened) { opened in
      AdminHomeWidgetStudio(session: session, studio: studio(opened)) { self.opened = nil }
        .nessieTheme(palette.conversationTheme)
        .environment(\.nessieStrings, palette.conversationStrings)
    }
  }

  private var cloudWords: String? {
    library.isInCloud.map { adminText($0 ? "homeWidgets.inCloud" : "homeWidgets.notInCloud") }
  }

  private func studio(_ opened: Opened) -> HomeWidgetStudio {
    switch opened {
    case .blank: return HomeWidgetStudio(api: session.api, language: language)
    case .idea(_, let design): return HomeWidgetStudio(api: session.api, language: language, starter: design)
    case .own(let record): return HomeWidgetStudio(api: session.api, language: language, record: record)
    }
  }

  private func readIdeas() async {
    ideasFailed = false
    do {
      let answer = try await session.get(
        "/api/v1/integrations/home-widgets/starters?language=" + adminQuery(language))
      ideas = answer.items.compactMap { idea in
        guard let document = HomeWidgetJSON(idea["design"].json).data else { return nil }
        return HomeWidgetDesign(document: document).map { Idea(id: idea["key"].text, design: $0) }
      }
    } catch is CancellationError {
      return
    } catch {
      ideasFailed = ideas.isEmpty
    }
  }
}

private struct HomeWidgetGrid<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: NessieSize.pictureTile), spacing: NessieSpace.s16, alignment: .top)],
      spacing: NessieSpace.s16
    ) { content }
    .padding(.vertical, NessieSpace.s8)
    .nessiePageMargin()
  }
}

/// A widget in the gallery, with the values it shows for this person now.
private struct HomeWidgetTile: View {
  let api: ChatAPI
  let design: HomeWidgetDesign
  let picture: URL?
  let content: HomeWidgetContent?
  let open: () -> Void
  @State private var read: HomeWidgetContent?

  var body: some View {
    Button(action: open) {
      VStack(spacing: NessieSpace.s6) {
        HomeWidgetPreview(design: design, content: read ?? content ?? design.sample, picture: picture, size: .small)
        Text(design.name).nessieText(.footnote, .ink).lineLimit(1)
      }
    }
    .buttonStyle(.nessiePressable)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(design.name)
    .accessibilityHint(design.summary)
    .accessibilityAddTraits(.isButton)
    .task(id: design.document) { read = await HomeWidgetStudio.values(of: design, api) }
  }
}

/// A widget as the Home Screen draws it, scaled into the room it is given.
struct HomeWidgetPreview: View {
  let design: HomeWidgetDesign
  let content: HomeWidgetContent
  let picture: URL?
  let size: HomeWidgetSize
  /// How much larger than on the Home Screen it may be drawn.
  static let growth: CGFloat = 1.2

  var body: some View {
    let room = size.room
    Color.clear
      .aspectRatio(room.width / room.height, contentMode: .fit)
      .overlay {
        GeometryReader { place in
          ZStack {
            HomeWidgetBackdrop(design: design, picture: picture)
            HomeWidgetFace(design: design, content: content, size: size)
          }
          .frame(width: room.width, height: room.height)
          .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
          .dynamicTypeSize(.large)
          .scaleEffect(place.size.width / room.width, anchor: .topLeading)
        }
      }
      .frame(maxWidth: room.width * Self.growth)
      .accessibilityElement(children: .combine)
  }
}
