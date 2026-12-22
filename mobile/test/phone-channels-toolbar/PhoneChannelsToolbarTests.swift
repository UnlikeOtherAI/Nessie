import XCTest

final class PhoneChannelsToolbarTests: XCTestCase {
    func testTeamPickerOpensAcrossToolbarButton() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")
        app.activate()

        let channels = app.tabBars.buttons["Channels"].firstMatch
        XCTAssertTrue(channels.waitForExistence(timeout: 30), app.debugDescription)
        if !channels.isSelected { channels.tap() }
        XCTAssertTrue(app.descendants(matching: .any)["nessie.channels.home"].firstMatch.waitForExistence(timeout: 15),
                      app.debugDescription)
        let team = app.buttons["nessie.channels.team"]
        XCTAssertTrue(team.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(team.isHittable)
        XCTAssertEqual(team.frame.height, 44, accuracy: 0.001)

        let focus = app.buttons["Focus mode"]
        let account = app.buttons["nessie.channels.account"]
        let more = app.descendants(matching: .any).matching(NSPredicate(
            format: "label == %@ AND elementType IN %@", "More actions",
            [XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.popUpButton.rawValue]
        )).firstMatch
        let alerts = app.buttons["Alerts"].firstMatch
        for control in [alerts, focus, account] + (more.exists ? [more] : []) {
            XCTAssertTrue(control.isHittable, app.debugDescription)
            XCTAssertLessThanOrEqual(team.frame.maxX, control.frame.minX)
        }

        let close = app.buttons["nessie.team-picker.close"]
        for y in [0.2, 0.8] {
            for x in [0.07, 0.35, 0.85] {
                team.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
                XCTAssertTrue(close.waitForExistence(timeout: 3), "Picker did not open at (\(x), \(y))")
                close.tap()
                XCTAssertTrue(close.waitForNonExistence(timeout: 3))
            }
        }
        if more.exists {
            more.tap()
            XCTAssertTrue(app.buttons["Recent channels"].firstMatch.waitForExistence(timeout: 3))
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).tap()
        }
        // The header is the same on the next tab, to the point.
        let places = [team, alerts, focus, account].map(\.frame.origin)
        app.tabBars.buttons.element(boundBy: 1).tap()
        XCTAssertEqual([team, alerts, focus, account].map(\.frame.origin), places, app.debugDescription)
        channels.tap()
        alerts.tap()
        XCTAssertTrue(app.navigationBars["Alerts"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.buttons["Unread only"].firstMatch.isHittable)
    }
}
