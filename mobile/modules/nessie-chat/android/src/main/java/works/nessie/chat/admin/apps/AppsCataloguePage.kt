package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import works.nessie.ui.*

/** Keyboard for a web address: no capitals and no corrections. */
internal val appsAddressKeyboard = KeyboardOptions(
    keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
)

/** `/admin/apps`: the apps Nessie verifies, and the public store with its search, filters and shelves. */
@Composable
internal fun AppsCataloguePage(session: AdminSession) {
    var tier by rememberSaveable { mutableStateOf("") }
    var search by rememberSaveable { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var turn by remember { mutableIntStateOf(0) }
    var adding by remember { mutableStateOf(false) }
    val current = tier.ifEmpty { if (session.query["tier"] == "all") "all" else "integrations" }
    LaunchedEffect(search) {
        val typed = search.trim()
        if (typed.length >= 2) {
            delay(150)
            query = typed
        } else {
            query = ""
        }
    }
    AdminScreen(session.page, session.adminText("apps.catalogue.title"), onRefresh = { turn++ }) {
        NessieTabStrip(
            current, { tier = it },
            listOf(
                NessieTab("integrations", session.adminText("apps.page.integrations")),
                NessieTab("all", session.adminText("apps.page.allApps")),
            ),
        )
        NessiePageMargin {
            NessieSearchField(
                search, { search = it }, placeholder = session.adminText("apps.catalogue.searchPlaceholder"),
            )
        }
        key(turn) {
            if (current == "integrations") {
                AppsVerifiedList(session, query) { tier = "all" }
            } else {
                AppsStoreList(session, query, onClearSearch = { search = "" }) { adding = true }
            }
        }
    }
    NessieSheet(
        session.adminText("apps.custom.addApp"), adding, { adding = false }, size = NessieSheetSize.Large,
    ) {
        AppsCustomForm(session) { adding = false }
    }
}

/** Adds an app by the address its publisher gave, then opens it on Connect. */
@Composable
private fun AppsCustomForm(session: AdminSession, onClose: () -> Unit) {
    var address by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var missing by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    fun add() {
        val url = address.trim()
        missing = url.isEmpty()
        if (url.isEmpty()) return
        val body = appsBody("url" to url)
        val label = name.trim()
        if (label.isNotEmpty()) body.put("name", label)
        write.run(session.adminText("apps.custom.addError")) {
            val added = try {
                session.post("/api/v1/integrations/apps/custom", body)
            } catch (error: PageFailure) {
                val invalidUrl = !error.details?.obj("fieldErrors")?.appsStrings("url").isNullOrEmpty()
                if (!invalidUrl && error.appsCode != "SERVER_INVALID") throw error
                write.failure = session.adminText("apps.custom.invalidAddress")
                return@run
            }
            val app = added.obj("app")
            val id = app.appsText("slug") ?: added.appsText("appId") ?: app.id
            onClose()
            session.open("/admin/apps/${segment(id)}?connect=true")
        }
    }
    AppsProse(session.adminText("apps.custom.description"))
    NessiePageMargin {
        NessieFormField(
            session.adminText("apps.custom.address"), isRequired = true,
            error = if (missing) session.adminText("apps.custom.enterAddress") else write.failure,
        ) {
            NessieTextField(
                address, {
                    address = it
                    missing = false
                    write.failure = null
                }, placeholder = session.adminText("apps.custom.addressPlaceholder"),
                keyboardOptions = appsAddressKeyboard,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            "${session.adminText("apps.custom.name")} (${session.adminText("apps.custom.optional")})",
        ) {
            NessieTextField(name, { name = it }, placeholder = session.adminText("apps.custom.namePlaceholder"))
        }
    }
    AppsAction(
        if (write.busy) session.adminText("apps.custom.adding") else session.adminText("apps.custom.addApp"),
        variant = NessieButtonVariant.Primary, loading = write.busy, onClick = ::add,
    )
    AppsAction(session.adminText("apps.connect.cancel"), onClick = onClose)
}
