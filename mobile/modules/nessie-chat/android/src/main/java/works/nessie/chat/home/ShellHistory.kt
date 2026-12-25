package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Back, forward, recent conversations, alerts and help under the list beside a screen, as the web's bar has them.
 * The core works out what each may do and names them (`mobile/src/core/navigation/history-bar.ts`).
 */
@Composable
internal fun WithHistory(
    choose: (String) -> Unit, key: String = "history", alerts: String? = null, content: @Composable () -> Unit,
) {
    val json = LocalPagePalette.current[key]
    val history = remember(json) {
        json?.let { value ->
            runCatching { JSONObject(value) }
                .onFailure { Log.w("NessieHistory", "The history row was not read", it) }.getOrNull()
        }
    }
    if (history == null) {
        content()
        return
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) { content() }
        NessieScope(NessieScopeKind.Navigation) { HistoryRow(history, alerts, choose) }
    }
}

@Composable
private fun HistoryRow(history: JSONObject, alerts: String?, choose: (String) -> Unit) {
    var recent by remember { mutableStateOf(false) }
    val label = history.text("recent")
    Row(Modifier.fillMaxWidth().background(NessieTheme.palette.surface).padding(horizontal = NessieSpace.s12),
        horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        NessieIconButton(NessieIconName.ArrowLeft, history.text("back"), { choose("back") },
            enabled = history.optBoolean("canBack"))
        NessieIconButton(NessieIconName.ArrowRight, history.text("forward"), { choose("forward") },
            enabled = history.optBoolean("canForward"))
        NessieIconButton(NessieIconName.History, label, { recent = true })
        if (alerts != null) NessieIconButton(NessieIconName.Notifications, alerts, { choose("alerts") },
            badge = shellAlertCount(LocalPagePalette.current))
        NessieIconButton(NessieIconName.CircleHelp, history.text("help"), { choose("help") })
    }
    if (recent) {
        val places = history.rows("places").map { place ->
            NessieMenuItem(place.text("title"), id = place.id) { choose("open:" + place.id) }
        }
        val none = listOf(NessieMenuItem(history.text("noRecent"), enabled = false) {})
        NessieActions(label, true, { recent = false }, places.ifEmpty { none })
    }
}
