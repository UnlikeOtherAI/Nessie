package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** The restored menu uses the shared routes. Selecting a hosted destination
 * wakes Admin through the same scoped handoff as other native page links. */
@Composable
internal fun ReturningMenu(
    session: PageSession, section: String, work: DevOpenWork?, percent: Int? = null, minimum: Int = 0,
    resize: (Int) -> Unit = {},
) {
    if (section == "projects") {
        ProjectsMenuPage(session)
        return
    }
    val t = session.copy
    val dev = section == "dev"
    val title = LocalPagePalette.current["menuTitle"].orEmpty().ifBlank {
        if (dev) session.dev("work.title") else t("Clients")
    }
    var resizing by remember { mutableStateOf(false) }
    val current = session.uri.path.orEmpty()
    @Composable fun row(label: String, path: String, icon: NessieIconName, selected: Boolean = current == path) {
        NessieListRow(label, leading = NessieRowLeading.Icon(icon), isSelected = selected && percent != null,
            accessory = if (percent == null) NessieRowAccessory.Chevron else null, onClick = { session.open(path) })
    }
    NessieScope(NessieScopeKind.Navigation) {
        NessieScreen(topBar = { NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }) }) {
            if (percent != null && minimum < 40) {
                val label = t("Resize sidebar")
                NessieDisclosure(label, resizing, { resizing = it }) {
                    NessieStepper(label, percent, resize, min = minimum, max = 40)
                }
            }
            if (dev) {
                NessieSection {
                    row(session.dev("work.title"), "/dev/work", NessieIconName.Terminal,
                        current == "/dev" || current == "/dev/work")
                    row(session.dev("machines.title"), "/dev/machines", NessieIconName.Computer,
                        current == "/dev/machines" || current.startsWith("/dev/computers/"))
                    row(session.dev("builderella.title"), "/dev/builderella", NessieIconName.Terminal)
                    row(session.dev("dashboard.ci"), "/dev/failing-ci", NessieIconName.List)
                    row(session.dev("nav.deepTest"), "/dev/deeptest", NessieIconName.Checklist)
                    row(session.dev("modelPreferences.title"), "/dev/model-preferences", NessieIconName.Settings)
                }
                if (work != null) DevResumeRows(session, work, current)
            } else {
                NessieSection {
                    row(t("Dashboard"), "/comms/dashboard", NessieIconName.Dashboard,
                        current == "/comms" || current == "/comms/dashboard")
                    row(t("tasks.title"), "/comms/tasks", NessieIconName.Checklist)
                }
                NessieSection(title = t("Inbox")) {
                    row(t("All"), "/comms/inbox", NessieIconName.Inbox,
                        current == "/comms/inbox" || current.startsWith("/comms/conversations/"))
                    row(t("Mail"), "/mail", NessieIconName.Mail, current.startsWith("/mail"))
                    row(session.cal("title"), "/calendar", NessieIconName.Calendar)
                    row(outreachCopy(session, "b.title"), outboxHome, NessieIconName.Send)
                }
                NessieSection {
                    row(t("People"), "/comms/customers", NessieIconName.Contacts)
                    row(session.records("businesses.title"), "/comms/businesses", NessieIconName.Home)
                    row(session.records("profiles.roles.location"), "/comms/locations", NessieIconName.Globe)
                    row(newsletterCopy(session, "home.title"), newsletterHome, NessieIconName.Mail)
                    row(formsCopy(session, "title"), "/comms/contact-forms", NessieIconName.List)
                    row(t("Outreach"), outreachHome, NessieIconName.Send)
                }
                NessieSection(title = t("Settings")) {
                    row(clientsAccountsCopy(session, "accounts.title"), "/comms/accounts", NessieIconName.Person)
                    row(session.clientSettings("commsSavedReplies.title"), "/comms/saved-replies", NessieIconName.Reply)
                    row(session.clientSettings("commsOutbox.tracking.title"), "/comms/email-tracking", NessieIconName.Mail)
                    row(session.clientSettings("comms.translation.settingsTitle"), "/comms/translation-settings", NessieIconName.Globe)
                    row(session.clientSettings("shell.adminNav.adminNavigation.items.customerRecords"),
                        "/comms/crm-settings", NessieIconName.Settings)
                    row(session.clientSettings("commsOutbox.sales.title"), "/comms/sales-lifecycle", NessieIconName.List)
                }
            }
        }
    }
}
