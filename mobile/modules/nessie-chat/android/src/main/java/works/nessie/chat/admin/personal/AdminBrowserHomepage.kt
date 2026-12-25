package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_HOMEPAGE_KEY = "browser.homepage"

private fun adminHomepageAddress(raw: String): String? {
    val trimmed = raw.trim()
    val uri = Uri.parse(trimmed)
    val scheme = uri.scheme?.lowercase()
    val valid = (scheme == "http" || scheme == "https") && !uri.host.isNullOrEmpty() && uri.userInfo == null
    return if (valid) trimmed else null
}

/** The platform's cloud browser, and where a browser of the person's own account opens first. */
@Composable
internal fun AdminBrowserHome(session: AdminSession) {
    AdminCloudPlatform(session)
    AdminBrowserHomepage(session)
}

@Composable
private fun AdminCloudPlatform(session: AdminSession) {
    AdminPersonalLoad(
        session, "admin-cloud-availability", 0,
        load = { session.get("/api/v1/executors/browser-cloud/availability") },
        failure = session.adminText("browserCloud.cloud.accountsLoadFailed"),
    ) { data ->
        val reason = data.text("reason").ifEmpty { "billing_unavailable" }
        val lines = mutableListOf(
            if (data.optBoolean("available")) session.adminText("browserCloud.platform.available")
            else session.adminText("browserCloud.availability.${reason}"),
            session.adminText("browserCloud.platform.memberHelp"))
        val price = data.obj("tariff").text("pricePerMinute").toBigDecimalOrNull()
        if (price != null) {
            lines.add(
                session.adminText("browserCloud.platform.price", "price" to adminDollars(session, price)) +
                    " " + session.adminText("browserCloud.platform.perMinute"))
        }
        NessieSection {
            NessieListRow(
                session.adminText("browserCloud.platform.title"), subtitle = lines.joinToString("\n"),
                leading = NessieRowLeading.Icon(NessieIconName.Info), titleLines = 2, subtitleLines = 8)
        }
    }
}

private fun adminDollars(session: AdminSession, amount: BigDecimal): String =
    NumberFormat.getCurrencyInstance(session.page.copy.locale).apply {
        currency = Currency.getInstance("USD")
        minimumFractionDigits = 4
        maximumFractionDigits = 6
    }.format(amount)

@Composable
private fun AdminBrowserHomepage(session: AdminSession) {
    val actions = rememberActions()
    AdminPersonalLoad(
        session, "admin-homepage", actions.version,
        load = {
            val data = session.get(adminScopedSettingsPath(listOf(ADMIN_HOMEPAGE_KEY), session.viewer.teamId))
            adminSetting(data, ADMIN_HOMEPAGE_KEY)
        },
        failure = session.adminText("browserCloud.cloud.accountsLoadFailed"),
    ) { setting ->
        if (setting.has("canEdit") && !setting.optBoolean("canEdit")) {
            NessieSection {
                NessieValueRow(session.adminText("browserCloud.homepage.label"), setting.text("value"))
            }
        } else {
            AdminHomepageField(session, setting, actions)
        }
    }
    AdminPersonalProblem(actions.error)
}

@Composable
private fun AdminHomepageField(session: AdminSession, setting: JSONObject, actions: PageActions) {
    val own = if (setting.text("setAtScope") == "user") setting.text("value") else ""
    var draft by remember(own) { mutableStateOf(own) }
    var invalid by remember { mutableStateOf(false) }

    fun write(value: String?) {
        invalid = false
        actions.adminSave(session, failure = session.adminText("browserCloud.homepage.saveFailed")) {
            val body = JSONObject().put("scope", "user").put("locked", setting.optBoolean("lockedHere"))
                .put("value", adminPersonalValue(value))
            session.put("/api/v1/workflows/settings/scoped/" + segment(ADMIN_HOMEPAGE_KEY), body)
        }
    }

    val inherited = if (own.isEmpty()) setting.text("value") else ""
    NessiePageMargin {
        NessieFormField(
            session.adminText("browserCloud.homepage.label"),
            help = session.adminText("browserCloud.homepage.help"),
            error = if (invalid) session.adminText("browserCloud.homepage.invalidAddress") else null,
        ) {
            NessieTextField(
                draft, { draft = it },
                inherited.ifEmpty { session.adminText("browserCloud.homepage.placeholderUrl") },
                icon = NessieIconName.Link, hasError = invalid)
        }
    }
    AdminPersonalButtons {
        NessieButton(
            session.adminText("common.save"),
            {
                invalid = false
                if (draft.isBlank()) {
                    write(null)
                } else {
                    val address = adminHomepageAddress(draft)
                    if (address == null) invalid = true else write(address)
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
        if (own.isNotEmpty()) {
            NessieButton(session.adminText("browserCloud.homepage.clear"), { write(null) })
        }
    }
}
