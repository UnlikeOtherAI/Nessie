import XCTest

/// The screens in the dark. `run.sh` turns the simulator's appearance over before this class runs:
/// a test's own `XCUIDevice.appearance` changes nothing on the iOS 27 simulators.
final class FamilyDarkTests: FamilyWalkCase {
  func testScreens() throws {
    try server("reset")
    try open()
    home("Sarah")
    picture("120-dark-home")
    XCTAssertLessThan(lightness(), 0.4, "The app follows the device's dark appearance.")
    try open("/family/lists/a0000000-0000-4000-8000-000000000051")
    shown(button("Open Milk"))
    picture("121-dark-shopping")
    try open("/family/calendar")
    shown(named("Everyone"))
    picture("122-dark-calendar")
    try open("/family/chat")
    shown(text("Family chat"))
    button("Family chat").tap()
    shown(text("Who is collecting Mia from piano on Wednesday?"))
    picture("123-dark-family-chat")
    try open("/family/helpers")
    shown(anything("Meals and shopping"))
    picture("124-dark-helpers")
    try open("/family/safe")
    shown(anything("sarah.carter"))
    picture("125-dark-safe")
    try open("/family/parents")
    shown(anything("Last chat with Digit"))
    picture("126-dark-parents")
    try open(person: "tom")
    home("Tom")
    picture("127-dark-child-home")
  }
}
