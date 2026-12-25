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
  let keepers, devices, signIns, renewals, signOuts, sessions: Int

  func item(_ title: String) -> ServerItem? { tasks.first { $0.title == title } }
}

private struct ServerReply: Decodable { let data: Server }
private struct CredentialReply: Decodable {
  struct Held: Decodable { let credential: String }
  let data: Held
}

/// Launches the real Nessie Family app against the example server and gives the walks their
/// words for finding things on screen. The device it runs on decides whether the pictures are a
/// phone's or a tablet's.
class FamilyProbeCase: XCTestCase {
  let app = XCUIApplication()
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

  /// `state`, `reset`, `who?person=alex`, `set?tokenLife=125`…
  @discardableResult
  func server(_ action: String = "state") throws -> Server {
    try JSONDecoder().decode(ServerReply.self, from: try ask(action)).data
  }

  /// Starts the app. With a person it holds their sign-in already, as an app opened before does;
  /// with none it is an app nobody has signed in to.
  func open(_ path: String = "", person: String? = "parent", dark: Bool = false, credential: String? = nil) throws {
    continueAfterFailure = false
    app.terminate()
    var held = credential
    if held == nil, let person {
      let reply = try ask("credential?person=" + person)
      held = try JSONDecoder().decode(CredentialReply.self, from: reply).data.credential
    }
    app.launchEnvironment = [
      "FAMILY_PATH": path, "FAMILY_ORIGIN": origin, "FAMILY_APPEARANCE": dark ? "dark" : "light",
      "FAMILY_CREDENTIAL": held ?? ""
    ]
    app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB"]
    app.launch()
  }

  func picture(_ name: String) {
    // Sheets, menus and the keyboard settle first.
    Thread.sleep(forTimeInterval: 0.9)
    guard let folder = ProcessInfo.processInfo.environment["FAMILY_SHOTS"] else { return }
    try? XCUIScreen.main.screenshot().pngRepresentation
      .write(to: URL(fileURLWithPath: folder).appendingPathComponent((isPad ? "pad-" : "phone-") + name + ".png"))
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

  /// A failed step leaves a picture of the screen it failed on. What the system warns about while
  /// the app runs is no step of the journey: it names no line of it and leaves no picture.
  override func record(_ issue: XCTIssue) {
    if issue.sourceCodeContext.location != nil || [.thrownError, .uncaughtException].contains(issue.type) {
      let test = name.replacingOccurrences(of: "FamilyProbeTests.", with: "")
        .trimmingCharacters(in: CharacterSet(charactersIn: "-[]")).replacingOccurrences(of: " ", with: "-")
      picture("FAILED-" + test)
    }
    super.record(issue)
  }

  /// The conversation that is open: the control that sends into it.
  var conversation: XCUIElement { app.buttons["Send message"].firstMatch }

  func eventually(_ what: String, _ test: () throws -> Bool) throws {
    for _ in 0..<24 {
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
    guard words.hasSuffix("\n") else { return field.typeText(words) }
    // A simulator's keyboard now and then drops a letter: the line is whole before Return sends it.
    let line = String(words.dropLast())
    field.typeText(line)
    for _ in 0..<3 {
      let typed = field.value as? String ?? ""
      guard typed != line, line.hasPrefix(typed) else { break }
      field.typeText(String(line.dropFirst(typed.count)))
    }
    field.typeText("\n")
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

  /// A tab of the phone's bar. A page may have a control of the same name, so it is the one at the
  /// foot of the screen; a tab with something waiting says how many beside its name.
  func tab(_ title: String, wait: TimeInterval = 3) -> XCUIElement? {
    let exact = NSPredicate(
      format: "label == %@ OR label BEGINSWITH %@ OR label ENDSWITH %@", title, title + ",", ", " + title)
    let found = app.buttons.matching(exact)
    guard found.firstMatch.waitForExistence(timeout: wait) else { return nil }
    let foot = app.frame.maxY - 110
    return found.allElementsBoundByIndex.last { $0.frame.midY > foot }
  }

  /// Whether this person is offered a section at all: in the column, or behind More.
  func offered(_ section: String) -> Bool {
    marked("family.column." + section).exists || marked("family.more." + section).exists
  }

  /// Opens what sits behind the phone's last tab. A tablet shows everything in its column already.
  func openMore() {
    guard !isPad else { return shown(marked("family.column.home")) }
    guard let more = tab("More", wait: 10) else { return XCTFail("No More tab.\n" + app.debugDescription) }
    more.tap()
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
    if let tab = tab(title) { return tab.tap() }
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
