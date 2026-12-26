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

  var body: some View {
    Color.clear
      .modifier(DocsDesignCreate(
        api: api, kind: $kind, place: { try await DocsDesignPlace.own(api) },
        created: { made = "/knowledge-base/pages/" + ClientsLink.segment($0.pageID) }, dismissed: leave))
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
