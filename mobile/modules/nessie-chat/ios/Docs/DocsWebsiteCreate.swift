import NessieUI
import SwiftUI

/// `/compose/website`, the Create menu's New website: the Documents sheet over whatever the person was looking at.
/// The page goes in their own documents, as the web's Create menu puts it (`DesignCreateDialog.tsx`).
struct DocsWebsiteCreate: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let action: ChatAction
  @State private var kind: DocsDesignKind?
  @State private var made: String?
  /// The page is there but the designer could not be asked. It is said before the page opens, as on the web.
  @State private var unasked = false
  @State private var telling = false

  var body: some View {
    Color.clear
      .modifier(DocsDesignCreate(
        api: api, kind: $kind, place: { try await DocsDesignPlace.own(api) },
        created: {
          made = "/knowledge-base/pages/" + ClientsLink.segment($0.pageID)
          unasked = !$0.asked
        },
        dismissed: { if unasked { telling = true } else { leave() } }))
      .nessieSheet(docsText("design.website.title"), isPresented: $telling) {
        NessieNotice(docsText("design.notAsked"), tone: .warning)
          .nessiePageMargin()
          .onDisappear(perform: leave)
      }
      .onAppear { kind = .website }
      .nessieTheme(palette.conversationTheme)
      .environment(\.nessieStrings, palette.conversationStrings)
  }

  private func leave() {
    NativeChatStatusInk.refresh?()
    if let made { action("navigate", made) } else { action("close", "") }
  }
}

extension DocsDesignPlace {
  /// The person's own documents, made on first use, with the names already taken at the top of them.
  static func own(_ api: ChatAPI) async throws -> DocsDesignPlace {
    let space = try await api.get("/api/v1/knowledge/my-docs", "POST", [:])["spaceId"].text
    guard !space.isEmpty else { throw ChatFailure(message: docsText("design.failed")) }
    let top = try await DocsAPI.pages(api, spaceID: space).filter { $0.parentID == nil }
    return DocsDesignPlace(spaceID: space, parentID: nil, taken: Set(top.map(\.title)))
  }
}
