import XCTest

/// What the family keeps: lists, the calendar, notes and the Safe.
final class FamilyThingsTests: FamilyProbeCase {
  func testLists() throws {
    try server("reset")
    try open("/family/lists")
    shown(button("Shopping"))
    shown(text("4 left"), 10)
    picture("40-lists")

    button("Shopping").tap()
    // An item is two buttons, one to tick it and one to open it, each named for what it does.
    shown(button("Open Milk"))
    picture("41-shopping")

    write("Eggs\n", into: app.textFields["Add an item"].firstMatch)
    try eventually("The new item reached the server.") { try server().item("Eggs") != nil }
    shown(button("Open Eggs"))

    button("Tick off Milk").tap()
    try eventually("The tick reached the server.") { try server().item("Milk")?.status == "done" }
    // What is ticked folds away under "Got (2)" until someone opens it.
    shown(button("Got ("))
    button("Got (").tap()
    shown(button("Put Milk back on the list"))
    picture("42-added-and-ticked")

    button("Open Clementines").tap()
    shown(anything("Who it's for"))
    picture("43-item")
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
    picture("44-list-options")
  }

  func testNewList() throws {
    try server("reset")
    try open("/family/lists")
    shown(button("New list"))
    button("New list").tap()
    write("Packing", into: app.textFields.firstMatch)
    picture("45-new-list")
    topmost("Make the list").tap()
    try eventually("The new list reached the server.") { try server().boards.contains { $0.name == "Packing" } }
    // A new list opens at once, empty.
    shown(app.textFields["Add an item"].firstMatch)
    picture("46-empty-list")
  }

  private func startEntry(_ title: String) {
    app.navigationBars.buttons["Add"].firstMatch.tap()
    write(title, into: app.textFields.firstMatch)
  }

  private func holdsEntry(_ title: String) throws -> Bool { try server().events.contains { $0.title == title } }

  func testCalendar() throws {
    try server("reset")
    try open("/family/calendar")
    shown(named("Everyone"))
    shown(text("Last checked"))
    // The days at the top are a named group, and each day in it keeps its own name.
    let weekday = Date.FormatStyle(locale: Locale(identifier: "en_GB")).weekday(.abbreviated).day()
    shown(button(Date().addingTimeInterval(24 * 60 * 60).formatted(weekday)), 5)
    // Two things at once for one person are said in words.
    shown(text("Tom has Football and Tom’s dentist at the same time"))
    picture("50-calendar")

    startEntry("Carol concert")
    topmost("Add").tap()
    // Who it is for is never filled in silently.
    shown(text("Choose who it's for."), 5)
    picture("51-who-is-it-for")
    topmost("Everyone").tap()
    topmost("Add").tap()
    try eventually("The entry reached the server.") { try holdsEntry("Carol concert") }
    shown(text("Added to"))
    shown(anything("Just added"))
    picture("52-entry-added")

    button("Undo").tap()
    try eventually("Undo took the entry back.") { try !holdsEntry("Carol concert") }
    picture("53-undone")

    // What the family sees of a person's calendar is theirs to choose, on Me.
    let settings = button("Calendar settings")
    reach(settings)
    settings.tap()
    shown(text("What the family sees of your calendar"), 10)
  }

  func testWhoseWeek() throws {
    try server("reset")
    try open("/family/calendar")
    shown(named("Tom"))
    named("Tom").tap()
    shown(app.navigationBars.matching(NSPredicate(format: "identifier CONTAINS %@", "s week")).firstMatch, 5)
    // One person's week keeps the whole family's entries and leaves out the others'.
    shown(button("Film night"))
    XCTAssertFalse(button("Parents’ evening").exists)
    picture("54-one-persons-week")
    named("Everyone").tap()
    shown(button("Parents’ evening"), 5)

    button("Seven days later").tap()
    shown(app.navigationBars.buttons["Today"].firstMatch, 5)
    picture("55-seven-days-later")
    app.navigationBars.buttons["Today"].firstMatch.tap()
    shown(button("Film night"))

    button("Film night").tap()
    shown(button("Remove"), 10)
    picture("56-entry-open")
  }

  /// `?new=` opens the form on that day, as Home's "Add" does.
  func testAskedDay() throws {
    try server("reset")
    let format = DateFormatter()
    format.dateFormat = "yyyy-MM-dd"
    try open("/family/calendar?new=" + format.string(from: Date().addingTimeInterval(24 * 60 * 60)))
    shown(text("Add to the family calendar"))
    picture("57-asked-day")
  }

  func testNotes() throws {
    try server("reset")
    try open("/family/notes")
    shown(text("Family notes"))
    shown(button("Wifi and bins"))
    shown(button("Present ideas"))
    picture("60-notes")

    // A note is written in the app's own editor and saves by itself.
    button("Holiday packing").tap()
    let title = app.textFields.matching(NSPredicate(format: "value == %@", "Holiday packing")).firstMatch
    shown(title)
    shown(text("Everyone in the family can read and change this note."))
    picture("61-note")
    title.tap()
    title.typeText(" list")
    try eventually("The note saved itself.") { try server().notes.contains { $0.title == "Holiday packing list" } }
    // What it holds is kept as it was: the heading and the bold word are still there.
    let kept = try server().notes.first { $0.title == "Holiday packing list" }?.text ?? ""
    XCTAssertTrue(kept.contains("<strong>"), kept)
    app.buttons["More for this note"].firstMatch.tap()
    shown(button("Move to My notes"), 5)
    picture("62-note-options")
  }

  func testNewAndReadOnlyNote() throws {
    try server("reset")
    try open("/family/notes")
    shown(button("School timetable"))
    // A note with a table is read here and changed where it was made.
    button("School timetable").tap()
    shown(text("so here you can only read it"))
    picture("63-note-read-only")

    try open("/family/notes")
    shown(text("My notes"))
    app.buttons["New note"].firstMatch.tap()
    shown(text("Where should the note go?"), 5)
    picture("64-new-note-where")
    topmost("My notes").tap()
    shown(text("Only you can see this note."))
    write("Books to read", into: app.textFields.firstMatch)
    try eventually("The new note was kept on the person's own shelf.") {
      try server().notes.contains { $0.title == "Books to read" && $0.shelf == "mine" }
    }
    picture("65-new-note")
  }

  func testSafe() throws {
    try server("reset")
    try open("/family/safe")
    shown(text("Only parents, and the grown-ups you let in, can open it."))
    shown(anything("sarah.carter"))
    picture("70-safe")

    // No screen holds a password until Show asks for it.
    XCTAssertFalse(anything("open sesame").exists)
    button("Show").tap()
    shown(anything("open sesame"))
    picture("71-safe-password-shown")

    button("Add a login").tap()
    write("Broadband", into: field("Broadband"))
    write("fibre and chips", into: app.secureTextFields.firstMatch)
    picture("72-safe-new-login")
    topmost("Save login").tap()
    try eventually("The new login reached the Safe.") {
      try server().logins.contains { $0.purpose == "Broadband" && $0.status == "active" }
    }
    shown(anything("Broadband"))

    button("Documents").tap()
    shown(anything("Passports.pdf"))
    picture("73-safe-documents")

    // A parent lets another grown-up in, or out again.
    button("Who can open it").tap()
    flip("Let Jo Carter open the Safe")
    try eventually("Jo was let into the Safe.") { try server().keepers == 2 }
    picture("74-safe-who")
  }

  /// A grown-up who is not a parent stays out until a parent lets them in.
  func testSafeClosed() throws {
    try server("reset")
    try open("/family/safe", person: "jo")
    shown(text("The Safe is for parents and the grown-ups they let in."))
    picture("75-safe-closed")
  }
}
