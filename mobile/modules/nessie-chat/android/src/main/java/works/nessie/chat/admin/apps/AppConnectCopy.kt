package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

/** What the catalogue can honestly say about an app's sign-in, and the fields it asks for. */
internal object AppConnectCopy {
    const val SHOPIFY_ID = "15c8ce94-3c9b-42a0-9edc-258acbf35197"
    const val DEV_T3_ID = "18a49f30-470a-41df-987a-130bfaa63842"

    private fun statesAuth(app: JSONObject): Boolean =
        app.text("appSource") !in listOf("mcp_registry", "nessie_catalog")

    fun publisher(session: AdminSession, app: JSONObject): String? {
        val vendor = app.appsText("vendor") ?: return null
        if (app.text("nessieApp") == "connector") {
            return session.adminText("apps.connect.providerReviewed", "vendor" to vendor)
        }
        if (app.text("trustLevel") == "community") {
            return session.adminText("apps.connect.providerCommunity", "vendor" to vendor)
        }
        return session.adminText("apps.connect.providerPublished", "vendor" to vendor)
    }

    fun authExpectation(session: AdminSession, app: JSONObject): String {
        val name = app.text("displayName")
        if (!statesAuth(app)) {
            return session.adminText("apps.connect.askSignIn", "publisher" to (app.appsText("vendor") ?: name))
        }
        if (app.id == SHOPIFY_ID) return session.adminText("apps.shopifyAdmin.credentials")
        return when (app.text("authMethod")) {
            "oauth2" -> session.adminText("apps.connect.oauthSignIn", "name" to name)
            "none" -> session.adminText("apps.connect.noSignInNeeded")
            else -> session.adminText("apps.connect.needsApiKey", "name" to name)
        }
    }

    fun authType(session: AdminSession, app: JSONObject): String {
        if (!statesAuth(app)) return session.adminText("apps.connect.checked")
        return when (app.text("authMethod")) {
            "oauth2" -> session.adminText("apps.connect.authNeeded")
            "none" -> session.adminText("apps.connect.noAuth")
            else -> session.adminText("apps.connect.keyNeeded")
        }
    }

    fun clientInstructions(session: AdminSession, app: JSONObject, serviceAccount: Boolean): String {
        if (app.id == SHOPIFY_ID) return session.adminText("apps.shopifyAdmin.credentials")
        val name = "app" to app.text("displayName")
        return if (serviceAccount) session.adminText("apps.ownClient.serviceAccountDetail", name)
        else session.adminText("apps.ownClient.detail", name)
    }

    fun guide(session: AdminSession, slug: String): String? = when (slug) {
        "shopify-admin" -> session.adminText("apps.shopifyAdmin.setup")
        "odoo" -> session.adminText("apps.odoo.setup")
        "google-analytics" -> session.adminText("apps.googleAnalytics.setup")
        "stripe" -> session.adminText("apps.stripeApi.setup")
        else -> null
    }

    fun fieldLabel(session: AdminSession, field: JSONObject, app: String): String {
        val kind = field.text("kind")
        val label = session.adminText("apps.fields.${kind}.label", "app" to app)
        return if (field.optBoolean("required")) label
        else session.adminText("apps.fields.optional", "label" to label)
    }

    fun fieldHelp(session: AdminSession, field: JSONObject, app: String): String {
        val kind = field.text("kind")
        return session.adminText("apps.fields.${kind}.help", "app" to app, "example" to field.text("example"))
    }

    fun fieldError(session: AdminSession, code: String, field: JSONObject, app: String): String {
        val kind = field.text("kind")
        return when (code) {
            "required" -> session.adminText("apps.fields.required")
            "unreachable" -> session.adminText("apps.fields.unreachable")
            "different" -> session.adminText("apps.fields.different", "app" to app)
            else -> session.adminText(
                "apps.fields.${kind}.invalid", "app" to app, "example" to field.text("example"),
            )
        }
    }

    fun values(fields: List<JSONObject>, typed: Map<String, String>): JSONObject {
        val out = JSONObject()
        fields.forEach { field ->
            val name = field.text("key")
            val value = typed[name].orEmpty().trim()
            if (value.isNotEmpty()) out.put(name, value)
        }
        return out
    }

    fun missing(fields: List<JSONObject>, typed: Map<String, String>): Map<String, String> =
        fields.filter { it.optBoolean("required") && typed[it.text("key")].orEmpty().isBlank() }
            .associate { it.text("key") to "required" }
}

/** The fields that say where an app lives, one input each. */
@Composable
internal fun AppConnectionFields(
    session: AdminSession, app: JSONObject, fields: List<JSONObject>, values: Map<String, String>,
    errors: Map<String, String>, onValues: (Map<String, String>) -> Unit,
) {
    val name = app.text("displayName")
    fields.forEach { field ->
        val id = field.text("key")
        key(id) {
            NessiePageMargin {
                NessieFormField(
                    AppConnectCopy.fieldLabel(session, field, name), isRequired = field.optBoolean("required"),
                    help = AppConnectCopy.fieldHelp(session, field, name),
                    error = errors[id]?.let { AppConnectCopy.fieldError(session, it, field, name) },
                ) {
                    NessieTextField(
                        values[id].orEmpty(), { onValues(values + (id to it)) }, placeholder = field.text("example"),
                        hasError = errors[id] != null, keyboardOptions = appsAddressKeyboard,
                    )
                }
            }
        }
    }
}

/** The link to the written setup steps of an app that needs them. */
@Composable
internal fun AppGuideRow(session: AdminSession, slug: String) {
    val detail = AppConnectCopy.guide(session, slug) ?: return
    NessieSection {
        NessieListRow(
            session.adminText("common.helpRail.guide"), subtitle = detail,
            accessory = NessieRowAccessory.Chevron, subtitleLines = 8,
            onClick = { session.openExternal("https://nessie.works/docs/mcp#$slug") },
        )
    }
}
