package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The coding sessions writing the code for the work shown above them: each row says its state, its
 * role and where it runs, and opens the ticket's page in Dev.
 */
@Composable
internal fun TicketWriters(store: TicketStore, workIds: List<String>) {
    val session = store.session
    var sessions by remember(store.taskId) { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(store.taskId, store.revision) {
        // A team without Dev names no writers, and neither does a reader the server refuses, as on the web.
        try {
            sessions = if (store.readsDev()) store.readWriters() else emptyList()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.i("NessieProjects", "The ticket's writers were not read", error)
        }
    }
    val route = store.onOpenRoute
    Column {
        sessions.filter { it.obj("lineage").text("workId") in workIds }.forEach { item ->
            val role = session.devWord("sessionRole", item.text("role"))
            val place = item.obj("machine").text("label")
                .ifEmpty { session.devWord("sessionSource", item.text("source")) }
            NessieListRow(
                item.text("title").ifEmpty { role }, subtitle = devDetails(role, place),
                meta = session.devSessionStatus(item), leading = NessieRowLeading.Icon(NessieIconName.Code),
                accessory = if (route == null) null else NessieRowAccessory.Chevron,
                onClick = route?.let { open -> { open(devTicketPath(store.taskId.orEmpty())) } },
            )
            NessiePageMargin {
                Column {
                    session.writerLineage(item.obj("lineage")).forEach { line ->
                        NessieText(line, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                    }
                }
            }
        }
    }
}

/** Where the code goes and which session, model and effort write it, line by line as on the web. */
internal fun PageSession.writerLineage(row: JSONObject): List<String> {
    val branch = row.text("branch").takeIf { it.isNotEmpty() }?.let {
        val named = "${row.text("repository")} · $it → ${row.text("base")}"
        val head = row.text("head").take(12)
        if (head.isEmpty()) named else "$named · $head"
    }
    val thread = row.text("threadId").ifEmpty { row.text("requestKey") }
    val threads = listOf(row.text("parentThreadId"), thread).filter { it.isNotEmpty() }.joinToString(" → ")
    val generation = "${ticket("writer.generation")} ${row.optInt("generation")}"
    val session = "${ticket("writer.session")} · $threads · $generation"
    val models = listOf(
        Triple("writer.configured", "configuredModel", "configuredEffort"),
        Triple("writer.observed", "observedModel", "observedEffort"),
    ).map { (word, model, effort) ->
        "${ticket(word)} · ${row.text(model).ifEmpty { "—" }} / ${row.text(effort).ifEmpty { "—" }}"
    }
    return listOfNotNull(branch, session) + models
}
