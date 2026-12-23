import XCTest

/// Signing in, staying signed in and signing out, with no web view of the app's own: the one
/// web step is the system's sign-in sheet, which closes by itself.
final class FamilySignInTests: FamilyProbeCase {
  private var signIn: XCUIElement { marked("family.sign-in") }

  func testSignInAndOut() throws {
    try server("reset")
    try open(person: nil)
    shown(signIn)
    shown(text("Signing in opens a secure page"))
    picture("00-welcome")
    signIn.tap()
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
    shown(signIn)
    try eventually("Signing out reached the server.") { try server().signOuts == 1 }
  }

  /// An app opened before holds its sign-in: no sheet, and access renewed by the app itself
  /// before it runs out.
  func testStoredSignIn() throws {
    try server("reset")
    // Access that lasts two minutes and four seconds is renewed every four.
    try server("set?tokenLife=124")
    try open()
    home("Sarah")
    XCTAssertEqual(try server().signIns, 0)
    try eventually("The app renewed its access by itself.") { try server().renewals >= 3 }
    visit("chat", title: "Chat")
    shown(text("Family chat"))
  }

  /// A sign-in the server no longer takes ends plainly, with the way back in.
  func testSpentSignIn() throws {
    try server("reset")
    try open(person: nil, credential: String(repeating: "x", count: 43))
    shown(text("You’ve been signed out. Sign in again."))
    shown(signIn)
    picture("04-signed-out-again")
  }

  /// The sign-in arrived in a team that is no family, and the provider wants the person there
  /// before it opens the family: the sheet comes back once, asking for the family by name.
  func testArrivesElsewhere() throws {
    try server("reset")
    try server("set?landsOutside=1&switchRefused=1")
    try open(person: nil)
    shown(signIn)
    signIn.tap()
    home("Sarah")
    XCTAssertEqual(try server().signIns, 2)
  }

  /// Somebody with no family names one, and its first steps open by themselves.
  func testNewFamily() throws {
    try server("reset")
    try server("who?person=alex")
    try open(person: nil)
    shown(signIn)
    signIn.tap()
    write("Reed family", into: field("e.g. The Carters"))
    picture("05-name-your-family")
    button("Make our family").tap()
    shown(text("Welcome to Reed family"), 30)
    XCTAssertTrue(try server().families.contains("Reed family"))
    picture("06-first-steps")

    button("Let's start").tap()
    shown(text("Step 2 of 4"))
    shown(anything("Gmail and Google Calendar"))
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
    shown(marked("family.conversation"))
    picture("12-new-family-chat")
  }
}
