@testable import NessieUI
import XCTest

final class ConversationRowTests: XCTestCase {
  @MainActor
  func testSourceProgressAndFullUnreadCountAreSpokenTogether() {
    let row = NessieConversationRow(
      "Faktury", preview: "Kontroluji platby", time: "09:44", unreadCount: 124,
      sourceIcon: .calendarClock, sourceLabel: "Plán", isSelected: true,
      runningLabel: "Probíhá", unreadLabel: "124 nepřečtených"
    ) {}
    XCTAssertEqual(row.sourceIcon, .calendarClock)
    XCTAssertEqual(row.subtitle, "Probíhá · Kontroluji platby")
    XCTAssertEqual(row.spokenLabel, "Faktury, Plán, Probíhá, Kontroluji platby, 09:44, 124 nepřečtených")
  }

  @MainActor
  func testProjectAndFailureStayVisibleWithoutAPreview() {
    let row = NessieConversationRow(
      "Brightwater", unreadCount: 103, sourceIcon: .checklist, sourceLabel: "Projekt", failedLabel: "Selhalo"
    ) {}
    XCTAssertEqual(row.sourceIcon, .checklist)
    XCTAssertEqual(row.subtitle, "Selhalo")
    XCTAssertEqual(row.spokenLabel, "Brightwater, Projekt, Selhalo, 103")
  }

  @MainActor
  func testReadChatOmitsIncompleteSourceAndStaleUnreadLabel() {
    let chat = NessieConversationRow("Objednávka", unreadLabel: "3 nepřečtené") {}
    XCTAssertNil(chat.sourceIcon)
    XCTAssertNil(chat.subtitle)
    XCTAssertEqual(chat.spokenLabel, "Objednávka")
    let unlabelled = NessieConversationRow(
      "Objednávka", preview: "Hotovo", unreadCount: -1, sourceIcon: .mail, sourceLabel: " ", unreadLabel: "?"
    ) {}
    XCTAssertNil(unlabelled.sourceIcon)
    XCTAssertEqual(unlabelled.subtitle, "Hotovo")
    XCTAssertEqual(unlabelled.spokenLabel, "Objednávka, Hotovo")
    let noIcon = NessieConversationRow("Objednávka", sourceLabel: "E-mail") {}
    XCTAssertEqual(noIcon.spokenLabel, "Objednávka")
  }
}
