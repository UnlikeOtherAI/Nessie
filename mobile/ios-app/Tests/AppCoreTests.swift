import XCTest
#if canImport(NessieFamily)
@testable import NessieFamily
#else
@testable import Nessie
#endif

@MainActor
final class AppCoreTests: XCTestCase {
  func testScreenBarRoutesNormalizesAndRedirects() {
    let phone = CoreLayout(besideList: false, clientsColumn: false)
    XCTAssertEqual(ScreenBarRoutes.normalizePathname("/channels/"), "/channels")
    XCTAssertEqual(ScreenBarRoutes.normalizePathname("/channels/abc?x=1#top"), "/channels/abc")
    XCTAssertEqual(ScreenBarRoutes.canonicalAddress("/", layout: phone), "/channels")
    XCTAssertEqual(
      ScreenBarRoutes.canonicalAddress("/channels/threads?tab=all", layout: phone),
      "/channels/inbox/threads?tab=all"
    )
    XCTAssertEqual(ScreenBarRoutes.canonicalAddress("/settings/usage", layout: phone), "/admin/billing")
    XCTAssertEqual(ScreenBarRoutes.canonicalAddress("/settings/keys", layout: phone), "/settings/security?tab=keys")
    XCTAssertNil(ScreenBarRoutes.internalPath("//evil.example/channels"))
    XCTAssertNil(ScreenBarRoutes.internalPath("https://app.nessie.works/channels"))
  }

  func testScreenBarRoutesReplacesProjectSiblings() {
    let phone = CoreLayout(besideList: false, clientsColumn: false)
    XCTAssertTrue(ScreenBarRoutes.replacesEntry(
      current: "/projects/alpha/board", target: "/projects/alpha/backlog", layout: phone
    ))
    XCTAssertFalse(ScreenBarRoutes.replacesEntry(
      current: "/projects/alpha/board", target: "/projects/beta/board", layout: phone
    ))
    XCTAssertTrue(ScreenBarRoutes.replacesEntry(current: "/channels/new", target: "/channels/123", layout: phone))
  }

  func testNavReducerTabSwitchPushBackAndSheet() {
    let phone = CoreLayout(besideList: false, clientsColumn: false)
    let tabs = [
      TabDef(key: "channels", title: "Channels", path: "/channels", sfSymbol: "bubble.left.and.bubble.right",
             kind: .section, projectID: nil),
      TabDef(key: "projects", title: "Projects", path: "/projects", sfSymbol: "folder",
             kind: .section, projectID: nil),
    ]
    var state = NavReducer.initial(tabs: tabs, layout: phone)
    XCTAssertEqual(state.selectedTab, "channels")
    XCTAssertEqual(state.top?.address, "/channels")

    state = NavReducer.reduce(state, .open(raw: "/projects/alpha/board", preferTab: nil))
    XCTAssertEqual(state.selectedTab, "projects")
    XCTAssertEqual(state.top?.address, "/projects/alpha/board")
    XCTAssertEqual(state.stack(for: "projects").count, 2)

    state = NavReducer.reduce(state, .open(raw: "/compose/ticket", preferTab: nil))
    XCTAssertEqual(state.sheet?.address, "/compose/ticket")

    state = NavReducer.reduce(state, .closeSheet)
    XCTAssertNil(state.sheet)

    state = NavReducer.reduce(state, .back)
    XCTAssertEqual(state.top?.address, "/projects")
  }

  func testThemeColorMathWCAGAndOrgDerivation() {
    let white = ThemeColorMath.parseRGB("#ffffff")
    let black = ThemeColorMath.parseRGB("#000000")
    XCTAssertNotNil(white)
    XCTAssertNotNil(black)
    if let white, let black {
      XCTAssertGreaterThan(ThemeColorMath.contrast(white, black), 20.0)
    }
    XCTAssertTrue(ThemeColorMath.isLightColor("#f5f5f5"))
    XCTAssertFalse(ThemeColorMath.isLightColor("#07152c"))

    let tokens = ThemeColorMath.deriveOrgTokens(
      dark: false, accent: "#2563eb", surface: "#ffffff", sidebarSeed: nil
    )
    XCTAssertEqual(tokens["accent"], "#2563eb")
    XCTAssertEqual(tokens["main"], "#ffffff")
    XCTAssertNotNil(tokens["tx"])
    XCTAssertNotNil(tokens["on-accent"])
  }

  func testLinkRouterClassifiesHostedAndSchemeLinks() {
    let config = AppConfig(
      variant: .nessie, appName: "Nessie", bundleID: "com.unlikeotherai.nessie", scheme: "nessie",
      appGroup: "group.com.unlikeotherai.nessie.dictation", apiOrigin: "https://api.nessie.works",
      adminURL: "https://app.nessie.works", authCallbackURL: "nessie://auth/callback",
      consentCallbackURL: "nessie://connector/callback", usageEndpoint: "", guidesURL: "",
      version: "0.1.3", buildNumber: "27",
      chrome: AppConfig.VariantChrome(
        paper: "#07152C", ink: "#ffffff", muted: "#999999", accent: "#2f80ed", accentStrong: "#1c6dd0"
      )
    )
    let router = LinkRouter(config: config)
    guard let authURL = URL(string: "nessie://auth/callback?code=abc"),
          let roomURL = URL(string: "https://app.nessie.works/channels/12345"),
          let tenantURL = URL(string: "https://acme.nessie.works/team-one/projects/alpha"),
          let outsideURL = URL(string: "https://example.com/channels/12345") else {
      XCTFail("Expected valid URLs")
      return
    }
    XCTAssertEqual(router.classify(authURL), .authCallback(authURL))
    XCTAssertEqual(router.classify(roomURL), .appAddress(address: "/channels/12345", teamSlug: nil))
    XCTAssertEqual(router.classify(tenantURL), .appAddress(address: "/projects/alpha", teamSlug: "team-one"))
    XCTAssertEqual(router.classify(outsideURL), .ignored)
  }

  func testCodeRedeemExtractsRawAndJSONTokens() {
    let rawToken = String(repeating: "a", count: 43)
    XCTAssertEqual(CodeRedeemView.extractDebugToken(from: rawToken, expectedOrigin: "https://app.nessie.works"), rawToken)

    let matchingJSON = "{\"url\":\"https://app.nessie.works\",\"token\":\"\(rawToken)\"}"
    XCTAssertEqual(
      CodeRedeemView.extractDebugToken(from: matchingJSON, expectedOrigin: "https://app.nessie.works"), rawToken
    )

    let wrongHostJSON = "{\"url\":\"https://other.example\",\"token\":\"\(rawToken)\"}"
    XCTAssertNil(CodeRedeemView.extractDebugToken(from: wrongHostJSON, expectedOrigin: "https://app.nessie.works"))
  }

  func testSessionOutcomeParsesMeAndErrors() {
    let json = JSONValue.decode("""
      {
        "user": {
          "id": "u1", "email": "ada@example.com", "displayName": "Ada",
          "roleIds": ["admin"], "preferredLanguage": "en-GB"
        },
        "context": { "organisationId": "org1", "teamId": "team1", "teamName": "Core", "interface": "work" },
        "provider": { "type": "uoa" }
      }
      """)
    let me = MeResponse.parse(json)
    XCTAssertEqual(me?.userID, "u1")
    XCTAssertEqual(me?.isAdminOrOwner, true)
    XCTAssertEqual(me?.teamID, "team1")
    XCTAssertEqual(me?.providerType, "uoa")
  }
}
