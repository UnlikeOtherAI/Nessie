import XCTest

/// What only parents have (children's chats and rules, people, the plan), and each person's Me.
final class FamilyParentsTests: FamilyWalkCase {
  private static let tom = "/family/parents/children/a0000000-0000-4000-8000-000000000013"

  func testParents() throws {
    try server("reset")
    try open("/family/parents")
    shown(text("Children can see that parents read their chats with helpers."))
    shown(anything("Last chat with Digit"))
    shown(anything("Not checked"))
    shown(anything("No chats with helpers yet"))
    picture("80-parents")

    button("Tom Carter").tap()
    shown(button("Fractions homework"))
    picture("81-child-chats")
    button("Fractions homework").tap()
    // A parent reads; nothing here writes into the child's chat.
    shown(text("You’re only reading."))
    shown(text("Good. Now add the tops and tell me what you get."))
    picture("82-child-chat")
    let earlier = button("Show earlier messages")
    reach(earlier)
    earlier.tap()
    shown(text("What is 3/4 + 1/8?"))

    // A rule for this helper is written where the chat is read.
    let rule = box("For example")
    reach(rule)
    rule.tap()
    rule.typeText("Show a worked example after two tries.")
    button("Add house rule").tap()
    try eventually("The house rule reached the server.") {
      try server().rules.contains("Show a worked example after two tries.")
    }
    shown(text("Added to the house rules."))
    picture("83-child-chat-rule")
  }

  func testChildRulesAndHours() throws {
    try server("reset")
    try open(Self.tom)
    shown(button("House rules"))
    button("House rules").tap()
    shown(anything("Give hints, not answers."))
    shown(text("For every child"))
    picture("84-child-rules")

    button("Helpers and hours").tap()
    shown(text("Helpers they can use"))
    shown(button("Digit"))
    flip("Helpers only answer at set times")
    shown(text("Days"))
    picture("85-child-helpers-and-hours")

    button("Child and alerts").tap()
    shown(text("Helpers use it to pitch what they say."))
    reach(text("Alerts you get"))
    picture("86-child-and-alerts")
  }

  func testPeople() throws {
    try server("reset")
    try open("/family/parents/people")
    shown(text("Sarah Carter (you)"))
    shown(text("Jo Carter"))
    shown(text("Tom Carter"))
    shown(anything("Invited as a grown-up"))
    picture("87-people")

    button("Invite a grown-up").tap()
    shown(text("Who are they?"))
    write("nan@carters.example", into: app.textFields.firstMatch)
    picture("88-invite")
    topmost("Send invitation").tap()
    try eventually("The invitation was sent.") {
      try server().invitations.contains { $0.email == "nan@carters.example" && !$0.child }
    }

    button("Add a child").tap()
    shown(text("They sign in with it."))
    write("Sam", into: app.textFields.element(boundBy: 0))
    write("sam@carters.example", into: app.textFields.element(boundBy: 1))
    picture("89-add-child")
    topmost("Send invitation").tap()
    try eventually("The child's invitation was sent.") {
      try server().invitations.contains { $0.email == "sam@carters.example" && $0.child && $0.name == "Sam" }
    }
    shown(anything("Invited as a child"))
  }

  func testPlan() throws {
    try server("reset")
    try open("/family/parents/plan")
    shown(text("£9.00"))
    shown(text("1,250 credits"))
    shown(text("You can’t pay in this app."))
    picture("90-plan")
  }

  func testMe() throws {
    try server("reset")
    try open("/family/me")
    shown(text("Your colour"))
    // A grown-up opens the pictures when they want another one.
    shown(button("Pick a picture"))
    picture("91-me")
    button("Pick a picture").tap()
    shown(button("Picture 1"))
    picture("91-me-pictures")
    button("Green").tap()
    try eventually("The colour was saved.") { try server().settings["parent"]?.contains("\"green\"") == true }

    let address = field("e.g. Tom")
    reach(address)
    write("Mum", into: address)
    shown(text("Saved. Helpers will call you this from now on."))
    XCTAssertTrue(try server().settings["parent"]?.contains("\"Mum\"") == true)

    reach(button("Beach house"))
    picture("92-me-account")
    // A tablet's column has Helpers and Help beside the page, so the row is found by its whole name.
    if !isPad { reach(named("Help")) }
    topmost("Help").tap()
    shown(text("Each page opens on the Nessie Family website."))
    shown(button("Starting"))
    picture("93-help")
  }

  /// The person's other family is one press away, and the app is then that family's.
  func testOtherFamily() throws {
    try server("reset")
    try open("/family/me")
    let other = button("Beach house")
    reach(other)
    other.tap()
    // Home again, and its heading names the other family.
    shown(text("· Beach house"), 30)
    visit("chat", title: "Chat")
    shown(text("Family chat"))
    XCTAssertFalse(text("Jo: I can, I finish at three.").exists)
    picture("94-other-family")
  }

  /// The language is the account's: chosen once, the whole app is drawn in it.
  func testLanguage() throws {
    try server("reset")
    try open("/family/me")
    // The app keeps the language on the device, where a server's reset does not reach it.
    addTeardownBlock { @MainActor in
      try self.open("/family/me")
      let english = self.button("English")
      self.reach(english)
      english.tap()
      try self.eventually("The app speaks English again.") { self.anything("Your colour").exists }
    }
    let czech = button("Čeština")
    reach(czech)
    czech.tap()
    try eventually("The language was saved.") { try server().languages["parent"] == "cs" }
    try eventually("The app speaks Czech.") { anything("Vaše barva").exists || anything("K vyřízení").exists }
    picture("95-czech")
    try open("/family/chat")
    shown(text("Rodinný chat"))
    picture("96-czech-chats")
  }
}
