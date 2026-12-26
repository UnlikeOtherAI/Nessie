import XCTest

/// A parent's Home, the way round the app, chats and helpers.
final class FamilyHomeTests: FamilyWalkCase {
  func testHome() throws {
    try server("reset")
    try open()
    home("Sarah")
    shown(text("Carter family"))
    // What is waiting for this parent, in the family's words.
    shown(anything("A new job from Jo Carter"))
    shown(anything("asked a helper about staying out late"))
    shown(anything("Piano lesson"))
    picture("20-home")

    let shopping = field("Add something…")
    reach(shopping)
    write("Eggs\n", into: shopping)
    try eventually("What was added on Home reached the list.") { try server().item("Eggs") != nil }
    reach(text("Only parents see this"))
    // Tom's newest chat with a helper: how many today, and with whom.
    shown(anything("with Digit"))
    picture("21-home-lists-and-children")
  }

  /// Every section, the way this device offers it.
  func testWayRound() throws {
    try server("reset")
    try open()
    home("Sarah")
    visit("chat", title: "Chat")
    // The section opens where it was left, and the server's reset took that chat away.
    if button("Back to chats").waitForExistence(timeout: 2) { button("Back to chats").tap() }
    shown(text("Family chat"))
    visit("lists", title: "Lists")
    shown(button("Shopping"))
    visit("calendar", title: "Calendar")
    shown(named("Everyone"))
    if !isPad {
      openMore()
      shown(marked("family.more.parents"))
      picture("22-more")
    }
    visit("notes", title: "Notes")
    shown(text("Family notes"))
    visit("helpers", title: "Helpers")
    shown(anything("Meals and shopping"))
    visit("safe", title: "Safe")
    shown(button("Add a login"))
    visit("parents", title: "Parents")
    shown(text("People and invitations"))
    visit("home", title: "Home")
    home("Sarah")
  }

  func testAskNessie() throws {
    try server("reset")
    try open()
    home("Sarah")
    write("What is for tea tonight?", into: app.textFields["Ask Nessie"].firstMatch)
    app.buttons["Ask"].firstMatch.tap()
    // Asking opens the person's own Nessie's chat, with the question in it and an answer after.
    shown(conversation)
    try eventually("The question reached Nessie.") {
      try server().sent.contains { $0.content == "What is for tea tonight?" }
    }
    shown(text("I can help with that."))
    picture("23-ask-nessie")
  }

  func testChats() throws {
    try server("reset")
    try open("/family/chat")
    shown(text("Family chat"))
    shown(text("Jo: I can, I finish at three."), 10)
    picture("24-chats")

    // The row says which chat it is, not the name of the list it is in.
    button("Family chat").tap()
    shown(text("Who is collecting Mia from piano on Wednesday?"))
    picture("25-family-chat")
    say("I will be home by six.")
    try eventually("What was said reached the family chat.") {
      try server().sent.contains { $0.content == "I will be home by six." && $0.room == "general" }
    }
    shown(text("I will be home by six."))
  }

  func testHelperChat() throws {
    try server("reset")
    try open("/family/helpers")
    shown(anything("Meals and shopping"))
    app.buttons["Chat with Basil"].firstMatch.tap()
    shown(text("Lentil soup tonight"))
    say("Add bread to the list please.")
    // A helper answers in the same chat.
    shown(text("On it. I will add what is missing to the shopping list."))
    picture("26-helper-chat")
  }

  func testNewChat() throws {
    try server("reset")
    try open("/family/chat")
    shown(text("Family chat"))
    app.buttons["New chat"].firstMatch.tap()
    shown(text("Who's in it?"))
    button("Jo Carter").tap()
    button("Tom Carter").tap()
    write("Football weekend", into: field("Football weekend"))
    picture("27-new-chat")
    marked("family.newChat.start").tap()
    try eventually("The new chat was made with its name and its people.") {
      try server().rooms.contains { $0.topic == "Football weekend" && $0.members.count == 3 }
    }
    shown(conversation)
    // Renaming, adding people and leaving are one menu.
    app.buttons["Chat options"].firstMatch.tap()
    shown(button("Add people"), 5)
    picture("28-chat-options")
  }

  func testHelpers() throws {
    try server("reset")
    try open("/family/helpers")
    shown(anything("Meals and shopping"))
    shown(anything("Maths tutor"))
    picture("30-helpers")

    // What a helper may do is on its card, and changes there.
    let basil = marked("family.helper.basil")
    reach(basil)
    shown(anything("Keep the family’s lists"))
    picture("31-helper-card")
    flip("See the family’s week", in: basil)
    try eventually("What Basil may do reached the server.") {
      try server().helpers.contains { $0.key == "basil" && $0.access.contains("calendar_read") }
    }

    app.swipeDown(velocity: .fast)
    button("Add a helper").tap()
    shown(anything("Calendar keeper"))
    picture("32-helper-shelf")
    let tick = named("Add Tick")
    reach(tick)
    tick.tap()
    shown(text("Tick will be able to:"))
    picture("33-add-helper")
    topmost("Add Tick").tap()
    try eventually("The new helper reached the server.") { try server().helpers.contains { $0.key == "tick" } }
  }
}
