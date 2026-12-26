import XCTest

/// Signing in, staying signed in and signing out. The one web step is the system's sign-in sheet.
final class FamilySignInTests: FamilyWalkCase {
  func testSignInAndOut() throws {
    try server("reset")
    try open(person: nil)
    shown(getIn)
    picture("00-welcome")
    signIn()
    picture("01-sign-in-sheet")
    home("Sarah")
    XCTAssertEqual(try server().signIns, 1)
    picture("02-signed-in")

    visit("me", title: "Me")
    let leave = button("Sign out")
    reach(leave)
    leave.tap()
    picture("03-sign-out")
    topmost("Sign out").tap()
    shown(getIn)
    try eventually("Signing out reached the server.") { try server().signOuts == 1 }
  }

  /// An app opened before holds its sign-in: no sheet, and access renewed as it runs out.
  func testStoredSignIn() throws {
    try open()
    home("Sarah")
    try server("reset")
    try server("set?tokenLife=5")
    app.terminate()
    app.launch()
    home("Sarah")
    XCTAssertEqual(try server().signIns, 0)
    Thread.sleep(forTimeInterval: 6)
    visit("chat", title: "Chat")
    shown(text("Family chat"))
    try eventually("The app renewed its access by itself.") { try server().renewals >= 2 }
  }

  /// A sign-in the server no longer takes ends plainly, with the way back in.
  func testSpentSignIn() throws {
    try server("reset")
    try open()
    home("Sarah")
    try open(person: nil)
    shown(text("Your session has ended. Sign in again to carry on."), 60)
    shown(getIn)
    picture("04-signed-out-again")
  }

  /// The sign-in arrived in a team that is no family, and the provider wants the person there
  /// before it opens the family: the sheet comes back once, asking for the family by name.
  func testArrivesElsewhere() throws {
    try server("reset")
    try server("set?landsOutside=1&switchRefused=1")
    try open(person: nil)
    signIn()
    allowSheet()
    home("Sarah")
    XCTAssertEqual(try server().signIns, 2)
  }

  /// Somebody with no family names one, and its first steps open by themselves.
  func testNewFamily() throws {
    try server("reset")
    try server("who?person=alex")
    try open(person: nil)
    signIn()
    shown(text("You’re not in a family yet"))
    button("Create a family").tap()
    write("Reed family", into: field("e.g. The Carters"))
    picture("05-name-your-family")
    topmost("Create family").tap()
    shown(text("Welcome to Reed family"), 30)
    XCTAssertTrue(try server().families.contains("Reed family"))
    picture("06-first-steps")

    button("Let's start").tap()
    shown(text("Step 2 of 4"))
    shown(button("Connect Google"))
    picture("07-first-steps-email")
    button("Do this later").tap()

    shown(text("Pick your first helpers"))
    button("Basil").tap()
    picture("08-first-steps-add-helper")
    topmost("Add Basil").tap()
    shown(anything("Basil is added"))
    picture("09-first-steps-helpers")
    button("Continue").tap()

    shown(text("Add your family"))
    shown(anything("Alex Reed"))
    picture("10-first-steps-people")
    button("Do this later").tap()

    shown(text("You're all set"))
    shown(text("What you left for later is waiting in Me"))
    picture("11-first-steps-done")
    button("Open the family chat").tap()
    // The new family's own chat, with nothing said in it yet.
    shown(conversation)
    picture("12-new-family-chat")
  }
}
