package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

private class AdvancedDoor(val name: String, val icon: NessieIconName, val label: String)

private fun doors(session: AdminSession): List<AdvancedDoor> = listOf(
    AdvancedDoor(
        "skills", NessieIconName.Book, session.adminText("shell.adminNav.adminNavigation.items.skills"),
    ),
    AdvancedDoor(
        "access-rules", NessieIconName.AccessRules,
        session.adminText("shell.adminNav.adminNavigation.items.accessRules"),
    ),
    AdvancedDoor(
        "browsers", NessieIconName.Apps, session.adminText("shell.adminNav.adminNavigation.items.cloudBrowsers"),
    ),
    AdvancedDoor(
        "pricing", NessieIconName.Pricing, session.adminText("shell.adminNav.adminNavigation.items.modelPricing"),
    ),
    AdvancedDoor(
        "models", NessieIconName.AiModels, session.adminText("shell.adminNav.adminNavigation.items.superModels"),
    ),
    AdvancedDoor(
        "model-profiles", NessieIconName.Bookmark,
        session.adminText("shell.adminNav.adminNavigation.items.modelProfiles"),
    ),
    AdvancedDoor(
        "telemetry", NessieIconName.Telemetry, session.adminText("shell.adminNav.adminNavigation.items.telemetry"),
    ),
    AdvancedDoor(
        "announcements", NessieIconName.Announcements,
        session.adminText("shell.adminNav.adminNavigation.items.announcements"),
    ),
    AdvancedDoor(
        "health", NessieIconName.Health, session.adminText("shell.adminNav.adminNavigation.items.systemHealth"),
    ),
    AdvancedDoor(
        "tool-feedback", NessieIconName.Tools,
        session.adminText("shell.adminNav.adminNavigation.items.toolFeedback"),
    ),
    AdvancedDoor(
        "agent-templates", NessieIconName.AgentStore,
        session.adminText("shell.adminNav.adminNavigation.items.agentTemplates"),
    ),
    AdvancedDoor(
        "agent-store-review", NessieIconName.ShieldCheck,
        session.adminText("shell.adminNav.adminNavigation.items.agentStoreReview"),
    ),
    AdvancedDoor(
        "safeguarding", NessieIconName.ShieldCheck,
        session.adminText("shell.adminNav.adminNavigation.items.safeguarding"),
    ),
    AdvancedDoor(
        "push", NessieIconName.MobilePush, session.adminText("shell.adminNav.adminNavigation.items.mobilePush"),
    ),
    AdvancedDoor(
        "debug", NessieIconName.Debug, session.adminText("shell.adminNav.adminNavigation.items.sessionDebug"),
    ),
).filter { it.name != "safeguarding" || session.viewer.safeguardingReviewer }

/** The way into every screen that looks after this whole installation. */
@Composable
internal fun AdvancedSuperUsersScreen(session: AdminSession) {
    AdminScreen(session.page, session.adminText("shell.adminNav.adminNavigation.items.superUsers")) {
        NessieSection {
            doors(session).forEach { door ->
                key(door.name) {
                    NessieListRow(
                        door.label, leading = NessieRowLeading.Icon(door.icon), accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("/admin/advanced/" + door.name) },
                    )
                }
            }
        }
    }
}
