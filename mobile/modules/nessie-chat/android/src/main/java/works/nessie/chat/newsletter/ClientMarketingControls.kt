package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import org.json.JSONObject
import works.nessie.ui.*

internal const val clientMarketingApi = "/api/v1/comms"

internal data class ClientMarketingOrigins(val admin: String, val teamGoogleReview: String? = null)

internal val LocalClientMarketingOrigins = staticCompositionLocalOf<ClientMarketingOrigins?> { null }

internal fun PageSession.clientMarketingScope(): Boolean =
    route.team.isNotBlank() && listOf("team", "teamId").all { name ->
        uri.getQueryParameters(name).all { it == route.team }
    }

internal fun clientMarketingQuery(path: String, vararg pairs: Pair<String, String>): String =
    Uri.parse(path).buildUpon().apply {
        pairs.filter { it.second.isNotEmpty() }.forEach { (name, value) -> appendQueryParameter(name, value) }
    }.build().toString()

internal fun clientMarketingBody(vararg values: Pair<String, Any?>) = JSONObject().apply {
    values.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}

internal fun JSONObject.clientMarketingLabel(): String =
    listOf("label", "name", "displayName", "address", "title", "email").firstNotNullOfOrNull {
        text(it).takeIf(String::isNotBlank)
    } ?: id

@Composable
internal fun ClientMarketingScreen(
    session: PageSession,
    title: String,
    failure: String,
    actions: PageActions,
    read: Read<*>,
    keepDuringRefreshFailure: Boolean = false,
    onBack: () -> Unit = { session.emit("back") },
    bottomBar: (@Composable () -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    NessieScreen(
        topBar = { PageTopBar(title, leading = NessieBarLeading.Back { onBack() }) },
        onRefresh = { actions.refresh() },
        bottomBar = bottomBar,
    ) {
        if (read.failed) NessieErrorState(failure, onRetry = actions::refresh)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
        if (read.value != null && (!read.failed || keepDuringRefreshFailure && !read.accessLost)) content()
    }
}

@Composable
internal fun ClientMarketingField(
    title: String,
    value: String,
    change: (String) -> Unit,
    multiline: Boolean = false,
) {
    NessiePageMargin {
        NessieFormField(title) {
            if (multiline) NessieTextArea(value, change, title)
            else NessieTextField(value, change, title)
        }
    }
}

@Composable
internal fun ClientMarketingChoice(
    title: String,
    value: String,
    choices: List<Pair<String, String>>,
    change: (String) -> Unit,
) {
    NessiePageMargin {
        NessieFormField(title) {
            NessieSelect(title, value, change, choices.map { NessieOption(it.first, it.second) })
        }
    }
}

@Composable
internal fun ClientMarketingLink(
    title: String, detail: String? = null, mark: NessieMarkName? = null, open: () -> Unit,
) {
    NessieListRow(title, subtitle = detail, leading = mark?.let(NessieRowLeading::Mark),
        accessory = NessieRowAccessory.Chevron, onClick = open)
}

internal fun List<JSONObject>.clientMarketingOptions() =
    filter { it.id.isNotEmpty() }.map { it.id to it.clientMarketingLabel() }
