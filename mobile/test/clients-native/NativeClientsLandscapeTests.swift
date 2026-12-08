import UIKit
import XCTest

final class NativeClientsLandscapeTests: ClientsFixtureCase {
    private var dashboard: XCUIElement {
        clientsMenu.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", "Dashboard")).firstMatch
    }

    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "Requires iPhone")
        try launchFixture(.portrait)
        try XCTSkipUnless(min(app.frame.width, app.frame.height) >= 600, "Requires a large iPhone display")
        addTeardownBlock { XCUIDevice.shared.orientation = .portrait }
    }

    private func detail(_ text: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch
    }

    private func showInDetail(_ row: XCUIElement) {
        for _ in 0..<10 {
            if row.exists && row.isHittable { return }
            page.swipeUp()
        }
        XCTAssertTrue(row.exists && row.isHittable, app.debugDescription)
    }

    private func assertSplit() {
        let split = NSPredicate { [self] _, _ in
            dashboard.exists && page.exists && dashboard.frame.maxX <= page.frame.minX + 1
        }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: split, evaluatedWith: app)], timeout: 20),
                       .completed, app.debugDescription)
    }

    func testConversationAndSidebarSurviveRotation() throws {
        XCTAssertTrue(dashboard.waitForExistence(timeout: 45), app.debugDescription)
        dashboard.tap()
        let customer = page.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Casey Morgan")).firstMatch
        XCTAssertTrue(customer.waitForExistence(timeout: 20), app.debugDescription)
        customer.tap()
        let receipt = detail("Fixture receipt " + (try fixture().marker))
        showInDetail(receipt)

        XCUIDevice.shared.orientation = .landscapeLeft
        assertSplit()
        showInDetail(receipt)
        XCTAssertTrue(receipt.isHittable && dashboard.isHittable, app.debugDescription)
        XCTAssertGreaterThan(abs(receipt.frame.midX - dashboard.frame.midX), dashboard.frame.width / 2)
        capture("clients-conversation-iphone-landscape")
        dashboard.tap()
        XCTAssertTrue(customer.waitForExistence(timeout: 20), app.debugDescription)
        customer.tap()
        showInDetail(receipt)

        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(dashboard.waitForNonExistence(timeout: 20), app.debugDescription)
        showInDetail(receipt)
    }

    func testLandscapeChannelsKeepsItsWebPresenter() {
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(dashboard.waitForExistence(timeout: 45), app.debugDescription)
        dashboard.tap()
        assertSplit()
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
