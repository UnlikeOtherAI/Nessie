import XCTest

final class PhoneChannelsToolbarTests: XCTestCase {
    func testTeamPickerOpensAcrossToolbarButton() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")
        app.launch()

        let team = app.buttons["nessie.channels.team"]
        if !team.waitForExistence(timeout: 5) {
            let channels = app.tabBars.buttons["Channels"].firstMatch
            XCTAssertTrue(channels.waitForExistence(timeout: 30), app.debugDescription)
            channels.tap()
        }
        XCTAssertTrue(team.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(team.isHittable)
        XCTAssertGreaterThanOrEqual(team.frame.height, 44)

        let close = app.buttons["nessie.team-picker.close"]
        for y in [0.2, 0.8] {
            for x in [0.07, 0.35, 0.85] {
                team.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
                XCTAssertTrue(close.waitForExistence(timeout: 3), "Picker did not open at (\(x), \(y))")
                close.tap()
                XCTAssertTrue(close.waitForNonExistence(timeout: 3))
            }
        }
    }
}
