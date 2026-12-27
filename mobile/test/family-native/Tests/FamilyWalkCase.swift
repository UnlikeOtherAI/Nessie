import XCTest

/// What the example server holds (`GET /__state`).
struct ServerItem: Decodable {
  let title, status: String
  let archivedAt: String?
}

struct ServerEntry: Decodable {
  let title: String
  /// Whom a calendar entry is for.
  let attendees: [String]?
}

struct ServerList: Decodable { let name: String }

struct ServerSent: Decodable { let room, content: String }

struct ServerNote: Decodable {
  let title: String
  let text: String?
  let status, shelf, kind: String
}

struct ServerLogin: Decodable {
  let purpose, userName: String?
  let status: String
}

struct ServerHelper: Decodable {
  let name, key: String
  let access: [String]
}

struct ServerRoom: Decodable {
  let label: String
  let topic: String?
  let members: [String]
  let helpers: Int
}

struct ServerInvitation: Decodable {
  let email: String
  let name: String?
  let status: String
  let child: Bool
}

struct ServerPerson: Decodable {
  let name: String
  let supervised: Bool
  let ageBand: String?
}

struct Server: Decodable {
  let tasks: [ServerItem]
  let events: [ServerEntry]
  let boards: [ServerList]
  let sent: [ServerSent]
  let notes: [ServerNote]
  let logins: [ServerLogin]
  let rules: [String]
  let helpers: [ServerHelper]
  let rooms: [ServerRoom]
  let invitations: [ServerInvitation]
  let people: [ServerPerson]
  /// Each person's own settings, as JSON text.
  let settings: [String: String]
  let languages: [String: String]
  let families: [String]
  let keepers, devices, signIns, renewals, signOuts, sessions, credentials: Int

  func item(_ title: String) -> ServerItem? { tasks.first { $0.title == title } }
}

private struct ServerReply: Decodable { let data: Server }
/// Launches the installed Nessie Family app against the example server and gives the walks their
/// words for finding things on screen. The device it runs on decides whether the pictures are a
/// phone's or a tablet's.
class FamilyWalkCase: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "works.nessie.family")
  let origin = ProcessInfo.processInfo.environment["FAMILY_ORIGIN"] ?? "http://127.0.0.1:6533"
  static let people = [
    "parent": "a0000000-0000-4000-8000-000000000011",
    "jo": "a0000000-0000-4000-8000-000000000012",
    "tom": "a0000000-0000-4000-8000-000000000013",
    "mia": "a0000000-0000-4000-8000-000000000014"
  ]
  var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

  private func ask(_ action: String) throws -> Data {
    let done = expectation(description: "server")
    var result: Result<Data, Error>?
    var request = URLRequest(url: try XCTUnwrap(URL(string: origin + "/__" + action)))
    request.httpMethod = action == "state" ? "GET" : "POST"
    URLSession.shared.dataTask(with: request) { data, _, error in
      result = Result {
        if let error { throw error }
        return data ?? Data()
      }
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 15)
    return try XCTUnwrap(result).get()
  }

  /// `state`, `reset`, `who?person=alex`, `keep?person=tom`, `set?tokenLife=125`…
  @discardableResult
  func server(_ action: String = "state") throws -> Server {
    try JSONDecoder().decode(ServerReply.self, from: try ask(action)).data
  }

  /// The sign-in screen's own button, and what only a signed-in person sees.
  var getIn: XCUIElement { app.buttons["Get in"].firstMatch }
  var isSignedIn: Bool { marked(isPad ? "family.column.home" : "family.tabs.home").exists }

  /// Starts the app as somebody, on one of its addresses. The sign-in stays on the device, so only
  /// a new person meets the sign-in screen. With nobody the app has lost its sign-in.
  func open(_ path: String = "", person: String? = "parent") throws {
    continueAfterFailure = false
    app.terminate()
    try server("keep" + (person.map { "?person=" + $0 } ?? ""))
    app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"]
    app.launch()
    guard let person else { return }
    // The app reopens where it was left, which can be a chat of an earlier walk that the example
    // server no longer has: the chats' own list first. A link sent while the app is still starting
    // is not heard on a busy Mac, so it is sent again.
    let chats = try address("/family/chat")
    var asked = Date.distantPast
    try eventually("The app opened.", 90) {
      if isSignedIn || getIn.exists { return true }
      if Date().timeIntervalSince(asked) > 12 {
        app.open(chats)
        asked = Date()
      }
      return false
    }
    if !isSignedIn {
      try server("who?person=" + person)
      signIn()
      try eventually("Signed in as " + person + ".", 60) { isSignedIn }
    }
    // A section is asked for by its own address, as a link or a notification asks for it.
    app.open(try address(path.isEmpty ? "/family" : path))
    refuseNotifications()
  }

  /// A link or a notification, to the app as it stands.
  func visit(_ path: String) throws { app.open(try address(path)) }

  /// How often the system's question about notifications is still waited for.
  private static var questionsAwaited = 3

  /// The system asks once, after the first sign-in on a device. Left on the screen, it holds the app still: a step
  /// then waits a minute for it, and what the app says for a few seconds is gone.
  private func refuseNotifications() {
    guard Self.questionsAwaited > 0 else { return }
    Self.questionsAwaited -= 1
    let refuse = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons
      .matching(NSPredicate(format: "label IN %@", ["Don’t Allow", "Don't Allow"])).firstMatch
    guard refuse.waitForExistence(timeout: 15) else { return }
    refuse.tap()
    Self.questionsAwaited = 0
  }

  private func address(_ path: String) throws -> URL {
    try XCTUnwrap(URL(string: "https://family.nessie.works/app" + path))
  }

  /// Signing in leaves the app once, for the system's own sign-in sheet. It asks first whether the
  /// app may use the server's page, and closes by itself.
  func signIn() {
    shown(getIn)
    getIn.tap()
    allowSheet()
  }

  /// The system's own question, "wants to use … to sign in", which comes with every sheet.
  func allowSheet() {
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Continue"].firstMatch
    if allow.waitForExistence(timeout: 10) { allow.tap() }
  }

  func picture(_ name: String) {
    // Sheets, menus and the keyboard settle first.
    Thread.sleep(forTimeInterval: 0.9)
    guard let folder = ProcessInfo.processInfo.environment["FAMILY_SHOTS"] else { return }
    try? XCUIScreen.main.screenshot().pngRepresentation
      .write(to: URL(fileURLWithPath: folder).appendingPathComponent((isPad ? "pad-" : "phone-") + name + ".png"))
  }

  /// How light the screen is as a whole, from 0 to 1.
  func lightness() -> CGFloat {
    let size = CGSize(width: 8, height: 8)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      XCUIScreen.main.screenshot().image.draw(in: CGRect(origin: .zero, size: size))
    }
    guard let data = small.cgImage?.dataProvider?.data as Data?, !data.isEmpty else { return 1 }
    // Alpha counts as light in every picture alike, so it is taken off again.
    let sum = data.reduce(0) { $0 + CGFloat($1) } / CGFloat(data.count) / 255
    return max(0, (sum - 0.25) / 0.75)
  }

  func text(_ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  func button(_ words: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  /// Whatever says these words: a pill inside a row is no text of its own.
  func anything(_ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  /// A button named exactly so: a person's name, where an entry's row has the name in it too.
  func named(_ name: String) -> XCUIElement { app.buttons[name].firstMatch }

  /// A control by the name the app gives it for walks like this one.
  func marked(_ identifier: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: identifier).firstMatch
  }

  func field(_ placeholder: String) -> XCUIElement {
    let named = app.textFields[placeholder].firstMatch
    if named.exists { return named }
    let same = NSPredicate(format: "placeholderValue == %@ OR label == %@", placeholder, placeholder)
    return app.textFields.matching(same).firstMatch
  }

  func shown(_ element: XCUIElement, _ seconds: TimeInterval = 20) {
    if element.waitForExistence(timeout: seconds) { return }
    // What was looked for comes first: the whole screen follows it.
    XCTFail("Not on screen: " + String(element.debugDescription.prefix(500)) + "\n" + app.debugDescription)
  }

  /// A failed step leaves a picture of the screen it failed on, and its elements. What the system warns about while
  /// the app runs is no step of the journey: it names no line of it and leaves no picture.
  override func record(_ issue: XCTIssue) {
    if issue.sourceCodeContext.location != nil || [.thrownError, .uncaughtException].contains(issue.type) {
      let test = name.replacingOccurrences(of: "FamilyWalk.", with: "")
        .trimmingCharacters(in: CharacterSet(charactersIn: "-[]")).replacingOccurrences(of: " ", with: "-")
      picture("FAILED-" + test)
      // What the walk could find on it, with where each stood: the picture alone does not tell.
      if let folder = ProcessInfo.processInfo.environment["FAMILY_SHOTS"] {
        try? app.debugDescription.write(
          toFile: folder + (isPad ? "/pad-" : "/phone-") + "FAILED-" + test + ".txt", atomically: true, encoding: .utf8)
      }
    }
    super.record(issue)
  }

  /// The conversation that is open: the control that sends into it.
  var conversation: XCUIElement { app.buttons["Send message"].firstMatch }

  func eventually(_ what: String, _ seconds: Int = 12, _ test: () throws -> Bool) throws {
    for _ in 0..<(seconds * 2) {
      if try test() { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTFail(what + "\n" + app.debugDescription)
  }

  /// A writing box, by the start of its hint: one line or several.
  func box(_ hint: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "placeholderValue BEGINSWITH %@", hint)).firstMatch
  }

  /// The last of several controls with one name is the one in the sheet on top.
  func topmost(_ name: String) -> XCUIElement {
    let all = app.buttons.matching(NSPredicate(format: "label == %@", name)).allElementsBoundByIndex
    return all.last { $0.isHittable } ?? all.last ?? app.buttons[name].firstMatch
  }

  /// Types into a field once it has the keyboard.
  func write(_ words: String, into field: XCUIElement) {
    shown(field)
    field.tap()
    let before = field.value as? String ?? ""
    let wasEmpty = before.isEmpty || before == field.placeholderValue
    let line = words.hasSuffix("\n") ? String(words.dropLast()) : words
    field.typeText(line)
    // A simulator's keyboard now and then drops a letter: the line is made whole before it counts.
    // A password shows only its dots, and is left as it was typed.
    if wasEmpty, field.elementType != .secureTextField {
      for _ in 0..<3 {
        let typed = field.value as? String ?? ""
        guard typed != line, typed != field.placeholderValue else { break }
        let whole = line.hasPrefix(typed)
        if !whole { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count)) }
        field.typeText(whole ? String(line.dropFirst(typed.count)) : line)
      }
    }
    if words.hasSuffix("\n") { field.typeText("\n") }
  }

  /// A switch is pressed on its knob: the middle of its row is only its name.
  func flip(_ words: String, in part: XCUIElement? = nil) {
    let row = (part ?? app).switches.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    shown(row)
    row.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
  }

  /// Brings something further down the page into view.
  func reach(_ element: XCUIElement, swipes: Int = 6) {
    for _ in 0..<swipes where !(element.exists && element.isHittable) { app.swipeUp(velocity: .slow) }
    shown(element, 5)
  }

  /// The title at the top of a note's page: a field that wraps, which the system may call a text view.
  var noteTitle: XCUIElement {
    let title = NSPredicate(format: "label == %@", "Document title")
    let field = app.textFields.matching(title).firstMatch
    return field.exists ? field : app.textViews.matching(title).firstMatch
  }

  /// The bar's own More, at the top of an open page; the phone's last tab has the same name.
  func openPageMenu() throws {
    let more = app.buttons.matching(NSPredicate(format: "label == %@", "More"))
    try eventually("The page has a More in its bar.") {
      more.allElementsBoundByIndex.contains { $0.frame.midY < 140 }
    }
    more.allElementsBoundByIndex.first { $0.frame.midY < 140 }?.tap()
  }

  /// A tab of the phone's bar. A page may have a control of the same name, so it is the one at the
  /// foot of the screen; a tab with something waiting says how many beside its name.
  func tab(_ title: String, wait: TimeInterval = 3) -> XCUIElement? {
    let exact = NSPredicate(
      format: "label == %@ OR label BEGINSWITH %@ OR label ENDSWITH %@", title, title + ",", ", " + title)
    let found = app.buttons.matching(exact)
    guard found.firstMatch.waitForExistence(timeout: wait) else { return nil }
    // While the app opens the bar is still below the screen, and is no place to press yet.
    let foot = (app.frame.maxY - 110)..<app.frame.maxY
    for _ in 0..<40 {
      if let tab = found.allElementsBoundByIndex.last(where: { foot.contains($0.frame.midY) }) { return tab }
      Thread.sleep(forTimeInterval: 0.3)
    }
    return nil
  }

  /// Whether this person is offered a section at all: in the column, or behind More.
  func offered(_ section: String) -> Bool {
    marked("family.column." + section).exists || marked("family.more." + section).exists
  }

  /// Opens what sits behind the phone's last tab. A tablet shows everything in its column already.
  func openMore() {
    guard !isPad else { return shown(marked("family.column.home")) }
    guard let more = tab("More", wait: 10) else { return XCTFail("No More tab.\n" + app.debugDescription) }
    press(more)
  }

  /// The bar slides into place as the app opens, and a tap is refused while it moves: it is pressed
  /// where it comes to rest.
  private func press(_ tab: XCUIElement) {
    var frame = tab.frame
    for _ in 0..<10 {
      Thread.sleep(forTimeInterval: 0.3)
      let now = tab.frame
      if now == frame { break }
      frame = now
    }
    tab.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
  }

  /// One of the app's sections, the way this device offers it: the bar at the bottom of a phone
  /// (and its More list), the column at the side of a tablet.
  func visit(_ section: String, title: String) {
    if isPad {
      let row = marked("family.column." + section)
      shown(row)
      row.tap()
      return
    }
    if let tab = tab(title) { return press(tab) }
    openMore()
    let row = marked("family.more." + section)
    shown(row)
    row.tap()
  }

  /// Says something in the conversation that is open.
  func say(_ words: String) {
    shown(conversation)
    let composer = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH %@", "Message"))
      .firstMatch
    shown(composer)
    composer.tap()
    composer.typeText(words)
    conversation.tap()
  }

  /// The Carters' Home, signed in: the greeting names whoever is looking. The example sign-in
  /// page names them too, and is not Home.
  func home(_ firstName: String) {
    let greeting = NSPredicate(format: "label CONTAINS %@ AND NOT (label BEGINSWITH 'Signing in as')", firstName)
    shown(app.staticTexts.matching(greeting).firstMatch, 30)
  }
}
