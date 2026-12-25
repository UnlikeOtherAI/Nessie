package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** The permissions asked of Google and Microsoft, and how each is said. */
internal object AppsConsent {
    val google = listOf(
        "gmail.read", "gmail.compose", "gmail.send", "gmail.modify", "calendar.read", "calendar.freebusy",
        "calendar.write", "meet.create", "contacts.read", "drive.read", "docs.read", "docs.write", "sheets.read",
        "sheets.write", "slides.read",
    )
    val microsoft = listOf(
        "mail.read", "mail.write", "mail.send", "calendar.read", "calendar.write", "teams.teams.read",
        "teams.channels.read", "teams.channels.send", "teams.chats.read", "teams.chats.send",
        "teams.meetings.create", "onedrive.read", "sharepoint.read", "excel.write",
    )

    /** The one permission only an organisation's administrator can grant. */
    const val ADMIN_ONLY = "teams.channels.read"

    /** Whether the installation's operator has approved this permission for the provider's sign-in. */
    fun approved(entry: JSONObject, id: String): Boolean =
        entry.optJSONArray("approvedCapabilities")?.appsStrings()?.contains(id) ?: true

    fun label(session: AdminSession, provider: String, id: String): String =
        if (provider == "google") session.adminText("settingsConnections.googleCapability.${id}.label")
        else session.adminText("settingsConnections.microsoftCapability.${id}.label")

    fun detail(session: AdminSession, provider: String, id: String): String =
        if (provider == "google") session.adminText("settingsConnections.googleCapability.${id}.description")
        else session.adminText("settingsConnections.microsoftCapability.${id}.description")
}

/** The permissions asked of Google or Microsoft, chosen before the provider's own sign-in opens. */
@Composable
internal fun AppsConsentPicker(session: AdminSession, provider: String) {
    val isGoogle = provider == "google"
    val listed = if (isGoogle) AppsConsent.google else AppsConsent.microsoft
    val all = listed.filter { isGoogle || it != AppsConsent.ADMIN_ONLY }
    var selected by remember(provider) { mutableStateOf(all.toSet()) }
    val write = rememberAppsWrite(session)
    val service = if (isGoogle) session.adminText("settingsConnections.googlePage.title") else "Microsoft"
    fun connect(ids: List<String>) {
        val failed = if (isGoogle) {
            session.adminText("settingsConnections.google.startFailed")
        } else {
            session.adminText("settingsConnections.integrations.connectFailed", "service" to service)
        }
        write.run(failed) {
            val answer = session.post(
                "/api/v1/comms/connections/$provider/start", appsBody("capabilities" to appsArray(ids)),
            )
            session.openExternal(answer.text("authorizeUrl"))
        }
    }
    AppsRead(
        session, "consent-$provider", { session.get("/api/v1/comms/providers") },
        session.adminText("settingsConnections.page.accountListError"),
    ) { data, _ ->
        val entry = data.rows("providers").firstOrNull { it.text("provider") == provider } ?: JSONObject()
        val available = entry.optBoolean("available")
        val granted = all.filter { AppsConsent.approved(entry, it) }
        val subset = listed.filter { it in selected && AppsConsent.approved(entry, it) }
        AppsStack {
            if (!available) {
                NessiePageMargin {
                    NessieNotice(
                        session.adminText("settingsConnections.integrations.notConfigured", "service" to service),
                    )
                }
            }
            NessieSection(title = session.adminText("settingsConnections.permissions.title")) {
                listed.forEach { id ->
                    key(id) {
                        val allowed = AppsConsent.approved(entry, id)
                        val notes = listOfNotNull(
                            AppsConsent.detail(session, provider, id),
                            if (id == AppsConsent.ADMIN_ONLY && !isGoogle) {
                                session.adminText("settingsConnections.microsoftPage.adminApproval")
                            } else {
                                null
                            },
                            if (allowed) null else session.adminText("settingsConnections.permissions.notEnabled"),
                        )
                        NessieSwitchRow(
                            AppsConsent.label(session, provider, id), allowed && id in selected,
                            { on ->
                                if (allowed && available && !write.busy) {
                                    selected = if (on) selected + id else selected - id
                                }
                            },
                            detail = notes.joinToString("\n"),
                        )
                    }
                }
            }
            if (!isGoogle) AppsProse(session.adminText("settingsConnections.microsoftPage.adminApprovalNote"))
            AppsFailure(write.failure)
            AppsAction(
                when {
                    write.busy -> session.adminText("settingsConnections.google.opening")
                    isGoogle -> session.adminText("settingsConnections.googlePage.grantAll")
                    else -> session.adminText("settingsConnections.microsoftPage.grantAll")
                },
                variant = NessieButtonVariant.Primary,
                disabled = !available || write.busy || granted.isEmpty(),
            ) { connect(granted) }
            AppsAction(
                session.adminText("settingsConnections.googlePage.grantSelected"),
                disabled = !available || write.busy || subset.isEmpty(),
            ) { connect(subset) }
        }
    }
}
