import XCTest

/// What the example server holds (`GET /__state`).
private struct ServerItem: Decodable {
  let title, status: String
  let archivedAt: String?
}

private struct ServerNamed: Decodable {
  let title: String?
  let name: String?
  /// Whom a calendar entry is for.
  let attendees: [String]?
}

private struct Server: Decodable {
  let tasks: [ServerItem]
  let events: [ServerNamed]
  let boards: [ServerNamed]

  func item(_ title: String) -> ServerItem? { tasks.first { $0.title == title } }
}

private struct ServerReply: Decodable { let data: Server }

/// Walks the family's lists, calendar and chats the way a parent and a child do, and pictures
/// each step. The device it runs on decides whether the pictures are a phone's or a tablet's.
final class FamilyProbeTests: XCTestCase {
  private let app = XCUIApplication()
  private let origin = ProcessInfo.processInfo.environment["FAMILY_ORIGIN"] ?? "http://127.0.0.1:6533"
  private static let people = [
    "parent": "a0000000-0000-4000-8000-000000000011",
    "tom": "a0000000-0000-4000-8000-000000000013",
    "mia": "a0000000-0000-4000-8000-000000000014"
  ]

  private func server(_ action: String = "state") throws -> Server {
    let done = expectation(description: "server")
    var result: Result<Server, Error>?
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__" + action)))
    request.httpMethod = action == "reset" ? "POST" : "GET"
    URLSession.shared.dataTask(with: request) { data, _, error in
      result = Result {
        if let error { throw error }
        return try JSONDecoder().decode(ServerReply.self, from: data ?? Data()).data
      }
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 15)
    return try XCTUnwrap(result).get()
  }

  private func open(_ path: String, person: String = "parent", dark: Bool = false) throws {
    continueAfterFailure = false
    app.terminate()
    app.launchEnvironment = [
      "FAMILY_PATH": path, "FAMILY_ORIGIN": origin, "FAMILY_APPEARANCE": dark ? "dark" : "light",
      "FAMILY_TOKEN": person, "FAMILY_USER": Self.people[person] ?? "",
      "FAMILY_TEAM": "a0000000-0000-4000-8000-000000000001", "FAMILY_ORG": "a0000000-0000-4000-8000-000000000003",
      "FAMILY_TEAMS": #"[{"id":"a0000000-0000-4000-8000-000000000001","label":"Carter family"}]"#
    ]
    app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"]
    app.launch()
  }

  private func picture(_ name: String) {
    // Sheets, menus and the keyboard settle first.
    Thread.sleep(forTimeInterval: 0.9)
    guard let folder = ProcessInfo.processInfo.environment["FAMILY_SHOTS"] else { return }
    let device = UIDevice.current.userInterfaceIdiom == .pad ? "pad-" : "phone-"
    try? XCUIScreen.main.screenshot().pngRepresentation
      .write(to: URL(fileURLWithPath: folder).appendingPathComponent(device + name + ".png"))
  }

  private func text(_ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  private func button(_ words: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  /// Whatever says these words: a pill inside a row is no text of its own.
  private func anything(_ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  /// A button named exactly so: a person's name, where an entry's row has the name in it too.
  private func named(_ name: String) -> XCUIElement { app.buttons[name].firstMatch }

  private var screenPath: XCUIElement { app.staticTexts["page-screen-path"].firstMatch }

  private func shown(_ element: XCUIElement, _ seconds: TimeInterval = 20) {
    XCTAssertTrue(element.waitForExistence(timeout: seconds), app.debugDescription)
  }

  private func eventually(_ what: String, _ test: () throws -> Bool) throws {
    for _ in 0..<24 {
      if try test() { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTFail(what + "\n" + app.debugDescription)
  }

  /// The last of several controls with one name is the one in the sheet on top.
  private func topmost(_ name: String) -> XCUIElement {
    let all = app.buttons.matching(NSPredicate(format: "label == %@", name)).allElementsBoundByIndex
    return all.last { $0.isHittable } ?? all.last ?? app.buttons[name].firstMatch
  }

  func testLists() throws {
    _ = try server("reset")
    try open("/family/lists")
    shown(button("Shopping"))
    shown(text("4 left"), 10)
    picture("01-lists")

    button("Shopping").tap()
    // An item is two buttons, one to tick it and one to open it, each named for what it does.
    shown(button("Open Milk"))
    picture("02-shopping")

    let field = app.textFields["Add an item"].firstMatch
    shown(field)
    field.tap()
    field.typeText("Eggs\n")
    try eventually("The new item reached the server.") { try server().item("Eggs") != nil }
    shown(button("Open Eggs"))

    button("Tick off Milk").tap()
    try eventually("The tick reached the server.") { try server().item("Milk")?.status == "done" }
    // What is ticked folds away under "Got (2)" until someone opens it.
    shown(button("Got ("))
    button("Got (").tap()
    shown(button("Put Milk back on the list"))
    picture("03-added-and-ticked")

    button("Open Clementines").tap()
    shown(anything("Who it's for"))
    picture("04-item")
    let note = app.textFields.matching(NSPredicate(format: "value CONTAINS %@", "Clementines")).firstMatch
    shown(note, 5)
    note.tap()
    // Letters only: the iPad simulator lost a digit typed straight after a letter. The field is read
    // before Save, so a key that never arrived is not taken for a name that was not saved.
    note.typeText(" please")
    try eventually("The field holds what was typed.") { (note.value as? String) == "Clementines please" }
    topmost("Save").tap()
    try eventually("The new name reached the server.") { try server().item("Clementines please") != nil }

    button("List options").tap()
    shown(button("Rename"), 5)
    picture("05-list-options")
  }

  func testNewList() throws {
    _ = try server("reset")
    try open("/family/lists")
    shown(button("New list"))
    button("New list").tap()
    let name = app.textFields.firstMatch
    shown(name)
    name.tap()
    name.typeText("Packing")
    picture("06-new-list")
    topmost("Make the list").tap()
    try eventually("The new list reached the server.") { try server().boards.contains { $0.name == "Packing" } }
    // A new list opens at once, empty.
    shown(app.textFields["Add an item"].firstMatch)
    picture("07-empty-list")
  }

  private func startEntry(_ title: String) {
    app.navigationBars.buttons["Add"].firstMatch.tap()
    let what = app.textFields.firstMatch
    shown(what)
    what.tap()
    what.typeText(title)
  }

  private func holdsEntry(_ title: String) throws -> Bool { try server().events.contains { $0.title == title } }

  func testCalendar() throws {
    _ = try server("reset")
    try open("/family/calendar")
    shown(named("Everyone"))
    shown(text("Last checked"))
    // The days at the top are a named group, and each day in it keeps its own name.
    let weekday = Date.FormatStyle(locale: Locale(identifier: "en_GB")).weekday(.abbreviated).day()
    shown(button(Date().addingTimeInterval(24 * 60 * 60).formatted(weekday)), 5)
    // Two things at once for one person are said in words.
    shown(text("Tom has Football and Tom’s dentist at the same time"))
    picture("10-calendar")

    startEntry("Carol concert")
    topmost("Add").tap()
    // Who it is for is never filled in silently.
    shown(text("Choose who it's for."), 5)
    picture("11-who-is-it-for")
    topmost("Everyone").tap()
    topmost("Add").tap()
    try eventually("The entry reached the server.") { try holdsEntry("Carol concert") }
    shown(text("Added to"))
    shown(anything("Just added"))
    picture("12-entry-added")

    button("Undo").tap()
    try eventually("Undo took the entry back.") { try !holdsEntry("Carol concert") }
    picture("13-undone")

    // Connecting a calendar is the page's own screen.
    button("Calendar settings").tap()
    shown(screenPath, 10)
    XCTAssertEqual(screenPath.label, "/family/calendar")
  }

  func testWhoseWeek() throws {
    _ = try server("reset")
    try open("/family/calendar")
    shown(named("Tom"))
    named("Tom").tap()
    shown(app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS %@", "s week")).firstMatch, 5)
    // One person's week keeps the whole family's entries and leaves out the others'.
    shown(button("Film night"))
    XCTAssertFalse(button("Parents’ evening").exists)
    picture("14-one-persons-week")
    named("Everyone").tap()
    shown(button("Parents’ evening"), 5)

    button("Seven days later").tap()
    shown(app.navigationBars.buttons["Today"].firstMatch, 5)
    picture("15-seven-days-later")
    app.navigationBars.buttons["Today"].firstMatch.tap()
    shown(button("Film night"))

    button("Film night").tap()
    shown(button("Remove"), 10)
    picture("16-entry-open")
  }

  /// `?new=` opens the form on that day, as Home's "Add" does.
  func testAskedDay() throws {
    _ = try server("reset")
    let format = DateFormatter()
    format.dateFormat = "yyyy-MM-dd"
    try open("/family/calendar?new=" + format.string(from: Date().addingTimeInterval(24 * 60 * 60)))
    shown(text("Add to the family calendar"))
    picture("17-asked-day")
  }

  func testChats() throws {
    _ = try server("reset")
    try open("/family/chat")
    shown(text("Family chat"))
    shown(text("Jo: I can, I finish at three."), 10)
    picture("20-chats")
    // The row says which chat it is, not the name of the list it is in.
    button("Family chat").tap()
    // One conversation is the page's own screen.
    shown(screenPath, 10)
    XCTAssertTrue(screenPath.label.hasPrefix("/family/chat/a0000000"))
  }

  func testChild() throws {
    _ = try server("reset")
    try open("/family/lists/a0000000-0000-4000-8000-000000000052", person: "mia")
    shown(text("Feed the fish"))
    // Renaming and removing a list are a parent's.
    XCTAssertFalse(button("List options").exists)
    picture("30-child-to-do")
    try open("/family/chat", person: "mia")
    shown(text("Family chat"))
    picture("31-child-chats")
  }

  /// Ten to twelve: "My week", with nobody else to choose, and an entry that is the child's own.
  func testChildWeek() throws {
    _ = try server("reset")
    try open("/family/calendar", person: "tom")
    shown(text("My week"))
    shown(text("You have Football and Tom’s dentist at the same time"))
    XCTAssertFalse(named("Everyone").exists)
    XCTAssertFalse(button("Parents’ evening").exists)
    picture("32-child-week")

    startEntry("Chess club")
    shown(text("This goes in your week."), 5)
    picture("33-child-new-entry")
    topmost("Add").tap()
    try eventually("A child's entry is their own.") {
      try server().events.contains { $0.title == "Chess club" && $0.attendees == [Self.people["tom"] ?? ""] }
    }
    shown(text("Added to"))
  }

  /// Six to seven: "My day", with what is on now and next, tomorrow behind a press, and nothing to add.
  func testYoungDay() throws {
    _ = try server("reset")
    try open("/family/calendar", person: "mia")
    shown(text("My day"))
    shown(button("Piano lesson"))
    XCTAssertFalse(app.navigationBars.buttons["Add"].exists)
    XCTAssertFalse(button("Football").exists)
    picture("34-young-day")
    button("Tomorrow").tap()
    shown(button("Swimming lesson"), 5)
    picture("35-young-tomorrow")
    button("Ask a grown-up").tap()
    shown(screenPath, 10)
    XCTAssertTrue(screenPath.label.hasPrefix("/family/chat/a0000000"))
  }

  func testDark() throws {
    _ = try server("reset")
    try open("/family/lists/a0000000-0000-4000-8000-000000000051", dark: true)
    shown(button("Open Milk"))
    picture("40-dark-shopping")
    try open("/family/calendar", dark: true)
    shown(named("Everyone"))
    picture("41-dark-calendar")
    try open("/family/chat", dark: true)
    shown(text("Family chat"))
    picture("42-dark-chats")
  }
}
