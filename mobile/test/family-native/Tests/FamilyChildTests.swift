import XCTest

/// The same app for a child of ten, a child of six and a grown-up who is not a parent, and the
/// whole of it in the dark.
final class FamilyChildTests: FamilyWalkCase {
  /// Ten to twelve: helpers up front, their own jobs, and nothing that is the parents'.
  func testChildHome() throws {
    try server("reset")
    try open(person: "tom")
    home("Tom")
    shown(text("Your helpers"))
    shown(anything("Maths tutor"))
    shown(anything("Anything else"))
    shown(text("Your jobs"))
    shown(anything("Tidy your room"))
    picture("100-child-home")
    // A child is told that there are house rules, never what they say.
    reach(text("Your parents have set some rules for helpers."))
    XCTAssertFalse(anything("Give hints, not answers.").exists)
    picture("100-child-rules-notice")
    button("Got it").tap()
    try eventually("The notice stays read.") { try server().settings["tom"]?.contains("member-guidance") == true }

    let shopping = field("Add to the shopping list…")
    reach(shopping)
    write("Crisps\n", into: shopping)
    try eventually("What a child asked for reached the shopping list.") { try server().item("Crisps") != nil }
    shown(text("“Crisps” is on the list."))
    picture("100-child-asked-for")

    openMore()
    shown(isPad ? marked("family.column.calendar") : marked("family.more.calendar"))
    XCTAssertFalse(offered("parents"))
    XCTAssertFalse(offered("safe"))
    picture("101-child-menu")
  }

  /// A child's chat with a helper says who can read it, and the helper answers there.
  func testChildHelperChat() throws {
    try server("reset")
    try open(person: "tom")
    home("Tom")
    button("Digit").tap()
    shown(text("can read this chat"))
    shown(text("Good. Now add the tops and tell me what you get."))
    say("Seven eighths")
    shown(text("Good question. What do you think the first step is?"))
    picture("102-child-helper-chat")
  }

  func testChildList() throws {
    try server("reset")
    try open("/family/lists/a0000000-0000-4000-8000-000000000052", person: "mia")
    shown(text("Feed the fish"))
    // Renaming and removing a list are a parent's.
    XCTAssertFalse(button("List options").exists)
    picture("103-child-to-do")
    try open("/family/chat", person: "mia")
    shown(text("Family chat"))
    picture("104-child-chats")
  }

  /// Ten to twelve: "My week", with nobody else to choose, and an entry that is the child's own.
  func testChildWeek() throws {
    try server("reset")
    try open("/family/calendar", person: "tom")
    shown(text("My week"))
    shown(text("You have Football and Tom’s dentist at the same time"))
    XCTAssertFalse(named("Everyone").exists)
    XCTAssertFalse(button("Parents’ evening").exists)
    picture("105-child-week")

    app.buttons["Add"].firstMatch.tap()
    write("Chess club", into: app.textFields.firstMatch)
    shown(text("This goes in your week."), 5)
    picture("106-child-new-entry")
    topmost("Add").tap()
    try eventually("A child's entry is their own.") {
      try server().events.contains { $0.title == "Chess club" && $0.attendees == [Self.people["tom"] ?? ""] }
    }
    shown(text("Added to"))
  }

  /// Six to seven: three places only, larger rows, and a day instead of a week.
  func testYoungHome() throws {
    try server("reset")
    try open(person: "mia")
    home("Mia")
    shown(text("Your helpers"))
    shown(anything("Piano lesson"))
    XCTAssertFalse(offered("lists"))
    XCTAssertFalse(offered("parents"))
    if !isPad {
      XCTAssertNotNil(tab("Helpers"))
      XCTAssertNil(tab("More", wait: 1))
    }
    picture("107-young-home")
  }

  /// Six to seven: "My day", with what is on now and next, tomorrow behind a press, and nothing to add.
  func testYoungDay() throws {
    try server("reset")
    try open("/family/calendar", person: "mia")
    shown(text("My day"))
    shown(button("Piano lesson"))
    XCTAssertFalse(named("Add").exists)
    XCTAssertFalse(button("Football").exists)
    picture("108-young-day")
    button("Tomorrow").tap()
    shown(button("Swimming lesson"), 5)
    picture("109-young-tomorrow")
    // Asking a grown-up is the family chat.
    button("Ask a grown-up").tap()
    shown(conversation)
    shown(text("Who is collecting Mia from piano on Wednesday?"))
  }

  /// A grown-up who is not a parent: the family's things, and nothing of the children's chats.
  func testGrownUp() throws {
    try server("reset")
    try open(person: "jo")
    home("Jo")
    shown(anything("Piano lesson"))
    XCTAssertFalse(text("Only parents see this").exists)
    openMore()
    shown(isPad ? marked("family.column.notes") : marked("family.more.notes"))
    XCTAssertFalse(offered("parents"))
    picture("110-grown-up")
  }

  /// What is the parents' opens for nobody else, whatever address asks for it: they land on Home.
  func testNotTheirs() throws {
    try server("reset")
    try open("/family/parents/people", person: "tom")
    home("Tom")
    shown(text("Your helpers"))
    XCTAssertFalse(button("Invite a grown-up").exists)
    try open("/family/safe", person: "tom")
    home("Tom")
    XCTAssertFalse(text("The Safe is for parents and the grown-ups they let in.").exists)
    try open("/family/parents", person: "jo")
    home("Jo")
    XCTAssertFalse(text("Plan and payment").exists)
    picture("111-not-theirs")
  }

  func testDarkProbe() throws {
    try server("reset")
    try open(dark: true)
    home("Sarah")
    picture("P1-cold \(XCUIDevice.shared.appearance.rawValue) \(lightness())")
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 2)
    picture("P2-home-screen")
    let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    settings.launch()
    Thread.sleep(forTimeInterval: 3)
    picture("P3-settings \(lightness())")
    app.activate()
    Thread.sleep(forTimeInterval: 3)
    picture("P4-back \(lightness())")
    XCUIDevice.shared.appearance = .light
    Thread.sleep(forTimeInterval: 3)
    picture("P5-light \(lightness())")
    XCUIDevice.shared.appearance = .dark
    Thread.sleep(forTimeInterval: 3)
    picture("P6-dark-while-open \(lightness())")
  }

  func testDark() throws {
    try server("reset")
    try open(dark: true)
    home("Sarah")
    picture("120-dark-home")
    XCTAssertLessThan(lightness(), 0.4, "The app follows the device's dark appearance.")
    try open("/family/lists/a0000000-0000-4000-8000-000000000051", dark: true)
    shown(button("Open Milk"))
    picture("121-dark-shopping")
    try open("/family/calendar", dark: true)
    shown(named("Everyone"))
    picture("122-dark-calendar")
    try open("/family/chat", dark: true)
    shown(text("Family chat"))
    button("Family chat").tap()
    shown(text("Who is collecting Mia from piano on Wednesday?"))
    picture("123-dark-family-chat")
    try open("/family/helpers", dark: true)
    shown(anything("Meals and shopping"))
    picture("124-dark-helpers")
    try open("/family/safe", dark: true)
    shown(anything("sarah.carter"))
    picture("125-dark-safe")
    try open("/family/parents", dark: true)
    shown(anything("Last chat with Digit"))
    picture("126-dark-parents")
    try open(person: "tom", dark: true)
    home("Tom")
    picture("127-dark-child-home")
  }
}
