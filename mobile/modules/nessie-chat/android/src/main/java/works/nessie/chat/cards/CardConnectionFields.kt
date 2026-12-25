package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/*
 * An app's connection fields (`ConnectionField`): what a person gives besides the credential when the app lives
 * at their own address. The words come from the field's kind, as the web's `apps:fields.<kind>` does.
 */

private fun fieldLabel(t: PageCopy, field: JSONObject, app: String): String {
    val label = when (field.text("kind")) {
        "subdomain" -> t("%@ subdomain", app)
        "host" -> t("%@ server name", app)
        "store_domain" -> t("Store domain")
        "server_url" -> t("%@ website address", app)
        "account_email" -> t("Account email")
        "database" -> t("Database name")
        "username" -> t("%@ user name", app)
        "company_id" -> t("%@ company ID", app)
        "mcp_url" -> t("%@ MCP server address", app)
        "server_name" -> t("%@ MCP server name", app)
        "database_name" -> t("%@ database", app)
        "schema_name" -> t("%@ schema", app)
        "account_id" -> t("%@ account ID", app)
        "phone_number_id" -> t("%@ phone number ID", app)
        "manager_account_id" -> t("%@ manager account ID", app)
        else -> field.text("key")
    }
    return if (field.optBoolean("required")) label else t("%@ (optional)", label)
}

private fun fieldHelp(t: PageCopy, kind: String, app: String, example: String): String = when (kind) {
    "subdomain" -> t("The name at the start of your %@ address, before the first dot.", app)
    "host" -> t("The server name, without https:// or a path, such as %@.", example)
    "store_domain" -> t("Your store’s domain, such as %@.", example)
    "server_url" -> t("Starts with https://, with nothing after the address.")
    "account_email" -> t("The email address you sign in to %@ with.", app)
    "database" -> t("Add it only if your server asks for one.")
    "username" -> t("The user name you sign in to %@ with.", app)
    "company_id" -> t("The number %1\$@ shows as your company ID, such as %2\$@.", app, example)
    "mcp_url" -> t("Copy the whole address %@ shows for its MCP server, starting with https://.", app)
    "server_name" -> t("The name of the MCP server you set up in %1\$@, such as %2\$@.", app, example)
    "database_name" -> t("The database that holds the MCP server, such as %@.", example)
    "schema_name" -> t("The schema that holds the MCP server, such as %@.", example)
    "account_id" -> t("The ID %1\$@ shows for your account, such as %2\$@.", app, example)
    "phone_number_id" ->
        t("The ID %1\$@ shows for the phone number, not the number itself, such as %2\$@.", app, example)
    "manager_account_id" ->
        t("Only if you reach the account through a manager account: the manager account’s ID, such as %@.", example)
    else -> ""
}

private fun fieldInvalid(t: PageCopy, kind: String, app: String, example: String): String = when (kind) {
    "subdomain" -> t("Enter only the subdomain: letters, numbers and hyphens, without dots or https://.")
    "host" -> t("Enter a server name such as %@, without https:// or a path.", example)
    "store_domain" -> t("Enter a domain such as %@, without https:// or a path.", example)
    "server_url" -> t("Enter an HTTPS website address without a path, password or query.")
    "account_email" -> t("Enter an email address.")
    "database" -> t("Enter a database name of up to 200 characters on one line.")
    "username" -> t("Enter the user name on one line, without a colon.")
    "company_id" -> t("Enter only the company ID, such as %@.", example)
    "mcp_url" -> t("Enter the whole https:// address %@ shows, without a password, ? or #.", app)
    "server_name" -> t("Enter only the server name, such as %@, without spaces or slashes.", example)
    "database_name" -> t("Enter only the database name, such as %@, without spaces or slashes.", example)
    "schema_name" -> t("Enter only the schema name, such as %@, without spaces or slashes.", example)
    "account_id" -> t("Enter only the account ID, such as %@.", example)
    "phone_number_id" -> t("Enter only the phone number ID, such as %@.", example)
    "manager_account_id" -> t("Enter the manager account ID, such as %@.", example)
    else -> t("Nessie does not recognize this detail.")
}

/** What was typed for each declared field, trimmed, with a missing required value named. */
internal fun checkConnectionFields(
    t: PageCopy, fields: List<JSONObject>, typed: Map<String, String>,
): Pair<Map<String, String>, Map<String, String>> {
    val values = mutableMapOf<String, String>()
    val errors = mutableMapOf<String, String>()
    fields.forEach { field ->
        val key = field.text("key")
        val text = typed[key].orEmpty().trim()
        if (text.isNotEmpty()) values[key] = text
        else if (field.optBoolean("required")) errors[key] = t("Enter this to connect.")
    }
    return values to errors
}

/** The server's refusal of the fields, by field; null when the error is about something else. */
internal fun connectionRefusals(
    t: PageCopy, error: Exception, fields: List<JSONObject>, app: String,
): Map<String, String>? {
    val failure = error as? PageFailure ?: return null
    if (failure.code != "CONNECTION_FIELDS_INVALID") return null
    val shown = mutableMapOf<String, String>()
    var saidDifferent = false
    failure.details?.rows("connectionFields").orEmpty().forEach { issue ->
        val key = issue.text("key")
        val field = fields.firstOrNull { it.text("key") == key } ?: return@forEach
        val code = issue.text("code")
        // An address another connection already holds is one fact about every field: said once, under the first.
        if (code == "different") {
            if (saidDifferent) return@forEach
            saidDifferent = true
        }
        shown[key] = when (code) {
            "required" -> t("Enter this to connect.")
            "unreachable" -> t("Nessie cannot reach this address. Check it and try again.")
            "different" -> t("%@ is already connected here at a different address. Enter that address, " +
                "or remove the other connection in Apps first.", app)
            "invalid" -> fieldInvalid(t, field.text("kind"), app, field.text("example"))
            else -> t("Nessie does not recognize this detail.")
        }
    }
    return shown.ifEmpty { null }
}

private fun fieldKeyboard(kind: String) = KeyboardOptions(
    capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
    keyboardType = when (kind) {
        "server_url", "mcp_url" -> KeyboardType.Uri
        "account_email" -> KeyboardType.Email
        else -> KeyboardType.Ascii
    },
)

@Composable
internal fun CardConnectionFieldInputs(
    t: PageCopy, fields: List<JSONObject>, app: String, values: Map<String, String>,
    errors: Map<String, String>, enabled: Boolean, onChange: (String, String) -> Unit,
) {
    fields.forEach { field ->
        val key = field.text("key")
        val kind = field.text("kind")
        val example = field.text("example")
        NessieFormField(fieldLabel(t, field, app), help = fieldHelp(t, kind, app, example), error = errors[key]) {
            NessieTextField(values[key].orEmpty(), { onChange(key, it) }, example, hasError = key in errors,
                enabled = enabled, keyboardOptions = fieldKeyboard(kind))
        }
    }
}
