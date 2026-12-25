package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val DOMAIN_PATH = "/api/v1/identity/team/custom-domain"

/** The team's own web address. */
@Composable
internal fun OrgEnterprise(session: AdminSession) =
    OrgScreen(session, session.adminText("settings.enterprise.title")) {
        OrgGate(session) { _, _ ->
            OrgLoaded(session, DOMAIN_PATH, failure = session.adminText("settings.enterprise.retry"), refusal = {
                session.adminText("settings.enterprise.unavailable").takeIf { _ ->
                    it.orgCode == "CUSTOM_DOMAINS_UNAVAILABLE"
                }
            }) { answer, reload -> OrgDomain(session, answer.obj("data"), reload) }
        }
    }

private fun domainMessage(session: AdminSession, error: Exception): String = when (error.orgCode) {
    "INVALID_HOSTNAME" -> session.adminText("settings.enterprise.invalid")
    "DOMAIN_IN_USE" -> session.adminText("settings.enterprise.inUse")
    "CUSTOM_DOMAINS_UNAVAILABLE" -> session.adminText("settings.enterprise.unavailable")
    else -> session.orgMessage(error, session.adminText("settings.enterprise.retry"))
}

@Composable
private fun OrgDomain(session: AdminSession, settings: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    val domain = settings.obj("domain")
    val saved = domain.text("hostname")
    var checked by remember { mutableStateOf<JSONObject?>(null) }
    var editing by remember { mutableStateOf(false) }
    var invalid by remember { mutableStateOf(false) }
    var hostname by remember { mutableStateOf("") }
    NessieSection(footer = session.adminText("settings.enterprise.original", "url" to settings.text("canonical"))) {
        NessieListRow(session.adminText("settings.enterprise.domain"), subtitle = saved.ifEmpty { null },
            leading = NessieRowLeading.Icon(NessieIconName.Globe), accessory = NessieRowAccessory.Chevron, onClick = {
                if (!action.busy) {
                    action.reset()
                    invalid = false
                    hostname = saved
                    editing = true
                }
            })
    }
    if (saved.isNotEmpty()) Records(session, settings, checked, action, test = {
        action.run("test", { domainMessage(session, it) }) {
            checked = session.post("$DOMAIN_PATH/test")
            reload()
        }
    }, remove = {
        action.run("remove", { domainMessage(session, it) }) {
            session.delete(DOMAIN_PATH)
            checked = null
            reload()
        }
    })
    if (!editing) OrgProblem(session, action)
    NessieSheet(session.adminText("settings.enterprise.domain"), editing, { if (!action.busy) editing = false },
        confirm = NessieSheetAction(session.adminText("settings.enterprise.save"), enabled = !action.busy,
            isLoading = action.running == "save", onClick = {
                val next = hostname.trim().lowercase()
                invalid = next.isEmpty()
                if (next == saved) editing = false
                else if (next.isNotEmpty()) action.run("save", { domainMessage(session, it) }) {
                    session.put(DOMAIN_PATH, orgBody("hostname" to next))
                    checked = null
                    editing = false
                    reload()
                }
            })) {
        OrgField(session.adminText("settings.enterprise.domain"), hostname, { hostname = it }, required = true,
            error = session.adminText("settings.enterprise.invalid").takeIf { invalid }, limit = 254)
        OrgProblem(session, action)
    }
}

@Composable
private fun Records(
    session: AdminSession, settings: JSONObject, checked: JSONObject?, action: OrgAction,
    test: () -> Unit, remove: () -> Unit,
) {
    val domain = settings.obj("domain")
    val saved = domain.text("hostname")
    var removing by remember { mutableStateOf(false) }
    OrgNote(session.adminText("settings.enterprise.records"))
    OrgCode(session, "CNAME · $saved", settings.text("target"))
    OrgCode(session, "TXT · _nessie.$saved", domain.text("challenge"))
    NessiePageMargin {
        NessieText(session.adminText("settings.enterprise.propagation"), role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted)
    }
    if (checked != null && checked.text("hostname") == saved) {
        val routing = checked.optBoolean("routing")
        val ownership = checked.optBoolean("ownership")
        if (routing && ownership) OrgNote(session.adminText("settings.enterprise.ok"), NessieTone.Success)
        if (!routing) OrgNote(session.adminText("settings.enterprise.fixRoute"), NessieTone.Warning)
        if (!ownership) OrgNote(session.adminText("settings.enterprise.fixProof"), NessieTone.Warning)
    }
    domain.text("activeHostname").takeIf(String::isNotEmpty)?.let {
        OrgNote(session.adminText("settings.enterprise.connected", "hostname" to it), NessieTone.Success)
    }
    val testing = action.running == "test"
    OrgButton(if (testing) session.adminText("settings.enterprise.testing")
        else session.adminText("settings.enterprise.test"), primary = true, loading = testing,
        enabled = !action.busy, onClick = test)
    val title = session.adminText("settings.enterprise.remove")
    OrgButton(title, destructive = true, loading = action.running == "remove", enabled = !action.busy) {
        removing = true
    }
    NessieConfirm(removing, title, title, session.adminText("common.cancel"),
        onConfirm = { removing = false; remove() }, onDismiss = { removing = false }, message = saved)
}
