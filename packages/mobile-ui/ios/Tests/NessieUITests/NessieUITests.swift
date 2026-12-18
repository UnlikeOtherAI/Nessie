import NessieUI
import NessieUIGallery
import SwiftUI
import UIKit
import XCTest

final class NessieUITests: XCTestCase {
  func testReadsCssColours() throws {
    let hex = try XCTUnwrap(NessieColor.components("#1f6feb"))
    XCTAssertEqual(hex.red, 31 / 255, accuracy: 0.0001)
    XCTAssertEqual(hex.blue, 235 / 255, accuracy: 0.0001)
    XCTAssertEqual(hex.alpha, 1)
    let short = try XCTUnwrap(NessieColor.components("#fff"))
    XCTAssertEqual(short.green, 1)
    let alpha = try XCTUnwrap(NessieColor.components("#00000080"))
    XCTAssertEqual(alpha.alpha, 128 / 255, accuracy: 0.0001)
    let rgba = try XCTUnwrap(NessieColor.components("rgba(11, 23, 42, 0.45)"))
    XCTAssertEqual(rgba.red, 11 / 255, accuracy: 0.0001)
    XCTAssertEqual(rgba.alpha, 0.45, accuracy: 0.0001)
    XCTAssertNil(NessieColor.components("tomato"))
    XCTAssertNil(NessieColor.components("#12"))
  }

  func testSurfaceDecidesTheScheme() {
    XCTAssertEqual(NessieColor.scheme(forSurface: "#ffffff"), .light)
    XCTAssertEqual(NessieColor.scheme(forSurface: "#0b1120"), .dark)
    XCTAssertEqual(NessieColor.scheme(forSurface: "#232646"), .dark)
  }

  func testHostColoursReplaceRolesAndSwitchTheScheme() {
    let palette = NessieTheme.light.content.applying([.surface: "#0b1120", .accent: "#ff0000", .ink: "nonsense"])
    XCTAssertEqual(palette.scheme, .dark)
    XCTAssertEqual(palette.accent, Color(red: 1, green: 0, blue: 0, opacity: 1))
    XCTAssertEqual(palette.ink, NessieTheme.light.content.ink)
  }

  func testEveryIconNameHasASystemSymbol() {
    for name in NessieIconName.allCases {
      XCTAssertNotNil(UIImage(systemName: name.symbol), "\(name.rawValue) → \(name.symbol) is not a system symbol")
    }
  }

  func testThemesFillEveryRole() {
    for theme in [NessieTheme.light, NessieTheme.dark] {
      for scope in NessieScope.allCases {
        let palette = theme.palette(scope)
        for role in NessieColorRole.allCases { XCTAssertNotEqual(palette[role], Color.clear) }
      }
    }
    XCTAssertEqual(NessieTheme.builtIn(.dark), NessieTheme.dark)
  }

  func testPageStringTakesBothNumbers() {
    XCTAssertEqual(NessieStrings().page(2, of: 7), "Page 2 of 7")
    var czech = NessieStrings()
    czech.pageOf = "Strana %1$d z %2$d"
    XCTAssertEqual(czech.page(3, of: 9), "Strana 3 z 9")
  }

  func testGalleryPagesAreUniqueAndCoverBothKinds() {
    let ids = NessieGallery.pages.map(\.id)
    XCTAssertEqual(Set(ids).count, ids.count)
    XCTAssertTrue(NessieGallery.pages.contains { $0.kind == .components })
    XCTAssertTrue(NessieGallery.pages.contains { $0.kind == .example })
  }
}
