import UIKit
import XCTest

final class NativeClientsLandscapeTests: ClientsFixtureCase {
    private var menu: XCUIElement { app.descendants(matching: .any)["nessie.interface.menu.clients"].firstMatch }
    private var dashboard: XCUIElement {
        menu.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", "Dashboard")).firstMatch
    }

    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "Requires iPhone")
        try launchFixture(.portrait)
        try XCTSkipUnless(min(app.frame.width, app.frame.height) >= 600, "Requires a large iPhone display")
        addTeardownBlock { XCUIDevice.shared.orientation = .portrait }
    }

    private func rotate(to orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let rotated = NSPredicate { [self] _, _ in (app.frame.width > app.frame.height) == orientation.isLandscape }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: rotated, evaluatedWith: app)], timeout: 20), .completed)
    }

    private func detail(_ text: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch
    }

    func testConversationAndSidebarSurviveRotation() throws {
        XCTAssertTrue(dashboard.waitForExistence(timeout: 45), app.debugDescription)
        dashboard.tap()
        let customer = page.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Casey Morgan")).firstMatch
        XCTAssertTrue(customer.waitForExistence(timeout: 20), app.debugDescription)
        customer.tap()
        let receipt = detail("Fixture receipt " + (try fixture().marker))
        XCTAssertTrue(receipt.waitForExistence(timeout: 20), app.debugDescription)

        rotate(to: .landscapeLeft)
        XCTAssertTrue(dashboard.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertTrue(receipt.isHittable && dashboard.isHittable, app.debugDescription)
        XCTAssertGreaterThan(abs(receipt.frame.midX - dashboard.frame.midX), dashboard.frame.width / 2)
        capture("clients-conversation-iphone-landscape")
        dashboard.tap()
        XCTAssertTrue(customer.waitForExistence(timeout: 20), app.debugDescription)
        customer.tap()
        XCTAssertTrue(receipt.waitForExistence(timeout: 20), app.debugDescription)

        rotate(to: .portrait)
        XCTAssertTrue(receipt.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(dashboard.isHittable, app.debugDescription)
    }

    func testLandscapeChannelsKeepsItsWebPresenter() {
        rotate(to: .landscapeLeft)
        XCTAssertTrue(dashboard.waitForExistence(timeout: 45), app.debugDescription)
        dashboard.tap()
        XCTAssertTrue(detail("Casey Morgan").waitForExistence(timeout: 20), app.debugDescription)

        let rail = app.descendants(matching: .any)["duo-tab-channels"].firstMatch
        let channels = rail.exists ? rail : app.tabBars.buttons["Channels"].firstMatch
        XCTAssertTrue(channels.waitForExistence(timeout: 10), app.debugDescription)
        channels.tap()
        XCTAssertTrue(page.waitForNonExistence(timeout: 15), app.debugDescription)
        let web = app.webViews.firstMatch
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: NSPredicate { _, _ in web.isHittable },
            evaluatedWith: web)], timeout: 15), .completed, app.debugDescription)
    }
}
