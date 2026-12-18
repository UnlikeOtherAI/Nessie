package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal const val CLIENTS_API = "/api/v1/comms"

internal fun clientsQuery(path: String, vararg parameters: Pair<String, String>): String =
    Uri.parse(path).buildUpon().apply {
        parameters.filter { it.second.isNotEmpty() }.forEach { (key, value) ->
            appendQueryParameter(key, value)
        }
    }.build().toString()

internal fun PageSession.clientsUpdate(vararg changes: Pair<String, String>) {
    val updates = changes.toMap()
    val next = uri.buildUpon().clearQuery()
    uri.queryParameterNames.filterNot(updates::containsKey).forEach { key ->
        uri.getQueryParameters(key).forEach { next.appendQueryParameter(key, it) }
    }
    updates.filterValues { it.isNotEmpty() }.forEach { (key, value) -> next.appendQueryParameter(key, value) }
    open(next.build().toString())
}

internal fun PageSession.clientsParam(key: String) = uri.getQueryParameter(key).orEmpty()

internal fun PageSession.clientsTeamMatches(): Boolean =
    listOf("team", "teamId").all { clientsParam(it).let { value -> value.isEmpty() || value == route.team } }

internal fun JSONObject.clientsLabel(): String = text("label").ifEmpty {
    text("displayName").ifEmpty { text("name").ifEmpty { text("title").ifEmpty { id } } }
}

internal fun clientsBody(vararg values: Pair<String, Any?>): JSONObject = JSONObject().apply {
    values.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}

internal suspend fun PageSession.clientsWrite(path: String, method: String, body: JSONObject) =
    exchange(path, method, body).obj("data")

@Composable
internal fun ClientsScreen(
    session: PageSession,
    title: String,
    actions: PageActions,
    content: @Composable () -> Unit,
) {
    NessieScreen(onRefresh = { actions.refresh() }, topBar = {
        NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
    }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (actions.busy != null) NessieSpinner(label = session.copy("Loading…"))
        content()
    }
}

@Composable
internal fun <T> ClientsRead(
    session: PageSession,
    read: Read<T>,
    actions: PageActions,
    failure: String,
    content: @Composable (T) -> Unit,
) {
    if (read.failed) NessieErrorState(failure, onRetry = actions::refresh)
    if (read.loading) NessieSpinner(label = session.copy("Loading…"))
    read.value?.let { content(it) }
}

@Composable
internal fun ClientsLink(title: String, detail: String? = null, onClick: () -> Unit) {
    NessieListRow(title = title, subtitle = detail, accessory = NessieRowAccessory.Chevron, onClick = onClick)
}

@Composable
internal fun ClientsField(label: String, value: String, change: (String) -> Unit) {
    NessiePageMargin {
        NessieFormField(label) { NessieTextField(value, change, label) }
    }
}

@Composable
internal fun ClientsPicker(
    label: String,
    value: String?,
    options: List<Pair<String, String>>,
    onChange: (String) -> Unit,
) {
    NessiePageMargin {
        NessieFormField(label) {
            NessieSelect(label, value, onChange, options.map { NessieOption(it.first, it.second) })
        }
    }
}


