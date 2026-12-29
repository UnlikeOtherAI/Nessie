import XCTest

/// Walks through one prepared email the way a person does, and pictures each step.
final class OutboxProbeTests: XCTestCase {
  private let app = XCUIApplication()
  private let origin = ProcessInfo.processInfo.environment["OUTBOX_ORIGIN"] ?? "http://127.0.0.1:6531"
  private let first = "/comms/outbox/a0000000-0000-4000-8000-000000000001?view=to_review"

  private struct Server: Decodable {
    struct Message: Decodable {
      let subject: String
      let body: String
      let to: String?
      let cc: String?
      let trackOpens: Bool?
    }
    struct Item: Decodable { let id, status, endpointId: String; let message: Message; let revision: Int }
    struct Revision: Decodable { let id: String; let expectedRevision: Int }
    struct Sent: Decodable { let action, endpointId: String }
    let items: [Item]
    let sent: [Sent]
    let confirmed: [Revision]
    var message: Message { items[0].message }
  }

  private func server(_ action: String = "state") throws -> Server {
    let done = expectation(description: "server")
    var result: Result<Server, Error>?
    URLSession.shared.dataTask(with: URL(string: origin + "/__" + action)!) { data, _, error in
      result = Result {
        if let error { throw error }
        struct Reply: Decodable { let data: Server }
        return try JSONDecoder().decode(Reply.self, from: data ?? Data()).data
      }
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 15)
    return try XCTUnwrap(result).get()
  }

  private func open(_ path: String? = nil, dark: Bool = false) throws {
    continueAfterFailure = false
    _ = try server("reset")
    app.launchEnvironment = [
      "OUTBOX_ORIGIN": origin, "OUTBOX_APPEARANCE": dark ? "dark" : "light"
    ]
    app.launchEnvironment["OUTBOX_PATH"] = path
    app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"]
    app.launch()
    guard let path else { return }
    XCTAssertTrue(body.waitForExistence(timeout: 20), app.debugDescription)
    XCTAssertTrue(text("Maple Studio").waitForExistence(timeout: 10) || dark || path == first, app.debugDescription)
  }

  private func picture(_ name: String) {
    // Sheets, menus and the keyboard settle first.
    Thread.sleep(forTimeInterval: 0.8)
    guard let folder = ProcessInfo.processInfo.environment["OUTBOX_SHOTS"] else { return }
    let device = UIDevice.current.userInterfaceIdiom == .pad ? "pad-" : ""
    try? XCUIScreen.main.screenshot().pngRepresentation
      .write(to: URL(fileURLWithPath: folder).appendingPathComponent(device + name + ".png"))
  }

  private var body: XCUIElement { app.textViews["Text"].firstMatch }
  private var keyboard: XCUIElement { app.keyboards.firstMatch }
  private var tools: XCUIElement { app.buttons["Formatting"].firstMatch }
  private var send: XCUIElement { app.navigationBars.buttons["Send email"].firstMatch }
  private func text(_ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }
  private func field(_ name: String) -> XCUIElement { app.textFields[name].firstMatch }

  private func eventually(_ what: String, _ test: () throws -> Bool) throws {
    for _ in 0..<20 {
      if try test() { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTFail(what)
  }

  func testSendAllConfirmsOnlyTheLoadedVersions() throws {
    try open()
    let button = app.navigationBars.buttons["Send all"].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 15))
    try eventually("Send all stayed disabled.") { button.isEnabled }
    button.tap()
    let dialog = app.alerts["Send 2 messages?"]
    XCTAssertTrue(dialog.waitForExistence(timeout: 5))
    dialog.buttons["Cancel"].tap()
    XCTAssertTrue(try server().confirmed.isEmpty)
    button.tap()
    XCTAssertTrue(dialog.waitForExistence(timeout: 5))
    dialog.buttons["Send all"].tap()
    try eventually("Missing confirmed versions.") { try server().confirmed.count == 2 }
    let result = try server()
    XCTAssertEqual(result.confirmed.map(\.id), result.items.map(\.id))
    XCTAssertEqual(result.confirmed.map(\.expectedRevision), result.items.map(\.revision))
  }

  func testUndoAfterRefusedEdit() throws {
    try open(first)
    let original = try server("refuse-edits").message.subject
    field("Subject").tap()
    app.typeText(" 2027")
    let warning = text("Could not complete this action.")
    XCTAssertTrue(warning.waitForExistence(timeout: 12), app.debugDescription)
    app.navigationBars.buttons["More"].firstMatch.tap()
    app.buttons["Undo my edits"].tap()
    try eventually("Undo left an unsaved subject or warning.") {
      self.field("Subject").value as? String == original && !warning.exists
    }
    let result = try server()
    XCTAssertEqual(result.items[0].revision, 1)
    XCTAssertTrue(result.sent.isEmpty && result.confirmed.isEmpty)
  }

  func testWritingAndSending() throws {
    try open(first)
    picture("01-letter")
    let screen = app.windows.firstMatch.frame
    XCTAssertGreaterThan(body.frame.height, screen.height * 0.6, "The whole text is laid out, not a box of it.")
    XCTAssertFalse(app.buttons["Formatting"].exists)

    // Cc comes with the address lines and leaves empty. The caret stands after the address.
    XCTAssertFalse(field("Cc").exists)
    let row = field("To").frame.height
    field("To").coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
    XCTAssertTrue(field("Cc").waitForExistence(timeout: 5), app.debugDescription)
    app.typeText("x")
    XCTAssertEqual(field("To").value as? String, "alex@example.invalidx")
    app.typeText(XCUIKeyboardKey.delete.rawValue)
    picture("02-copy")
    XCTAssertEqual(field("Cc").frame.height, row, accuracy: 2)
    XCTAssertLessThan(field("Cc").frame.minY - field("To").frame.maxY, row * 1.6, "An empty line is no taller.")
    XCTAssertFalse(app.buttons["Formatting"].exists)

    // The label of a line belongs to the line.
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: 30, dy: field("Subject").frame.midY)).tap()
    try eventually("An empty Cc goes away.") { !field("Cc").exists }
    app.typeText(" 2027")
    XCTAssertEqual(field("Subject").value as? String, "Paper for the spring run 2027")
    try eventually("The subject was not saved.") { try server().message.subject.hasSuffix("2027") }
    XCTAssertTrue(try server().message.body.contains("**one decision**"))

    // The tools stand above the keyboard, and only while the text has the caret.
    body.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.05)).tap()
    XCTAssertTrue(tools.waitForExistence(timeout: 5), app.debugDescription)
    picture("03-writing")
    XCTAssertTrue(keyboard.exists)
    XCTAssertLessThanOrEqual(tools.frame.maxY, keyboard.frame.minY + 1)
    tools.tap()
    XCTAssertTrue(app.buttons["Bold"].waitForExistence(timeout: 5))
    picture("04-formatting")
    tools.tap()
    app.buttons["Insert"].tap()
    XCTAssertTrue(app.buttons["Photo library"].waitForExistence(timeout: 5), app.debugDescription)
    picture("05-attachments")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()

    // This address is not theirs: one of their own is offered, and nothing goes out before Send.
    send.tap()
    let own = app.buttons["jamie@example.invalid"].firstMatch
    XCTAssertTrue(own.waitForExistence(timeout: 5), app.debugDescription)
    picture("06-sender")
    own.tap()
    XCTAssertTrue(text("Jamie Hart").waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertEqual(try server().sent.count, 0)
    picture("07-own-address")
    send.tap()
    try eventually("It was not sent.") { try server().sent.first?.action == "send" }
    XCTAssertEqual(try server().sent.first?.endpointId, "own")
    XCTAssertTrue(app.navigationBars["Sam Lee"].waitForExistence(timeout: 10), app.debugDescription)
    picture("08-next")
  }

  func testCaretStaysAboveTheKeyboard() throws {
    try open(first.replacingOccurrences(of: "001?", with: "002?"))
    for _ in 0..<4 { app.swipeUp() }
    picture("09-signature")
    let signature = text("Jamie Hart")
    body.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.99)).tap()
    XCTAssertTrue(tools.waitForExistence(timeout: 5), app.debugDescription)
    app.typeText("\nA new line.\nAnother.\nAnd one more, long enough that it wraps on to a second line of the letter.")
    picture("10-typed")
    // The last line, with the caret, stands between the bar and the tools, and the signature follows it.
    XCTAssertTrue(keyboard.exists)
    XCTAssertLessThan(body.frame.maxY, tools.frame.minY)
    XCTAssertGreaterThanOrEqual(signature.frame.minY, body.frame.maxY)
    try eventually("The text was not saved.") { try server().items[1].message.body.contains("And one more") }

    app.navigationBars.buttons["More"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Don’t send"].waitForExistence(timeout: 5), app.debugDescription)
    picture("11-more")
    app.buttons["Schedule…"].tap()
    XCTAssertTrue(app.buttons["Schedule"].waitForExistence(timeout: 5), app.debugDescription)
    picture("12-schedule")
  }

  func testDark() throws {
    try open(first, dark: true)
    picture("13-dark")
    body.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.05)).tap()
    XCTAssertTrue(tools.waitForExistence(timeout: 5))
    picture("14-dark-writing")
  }
}
