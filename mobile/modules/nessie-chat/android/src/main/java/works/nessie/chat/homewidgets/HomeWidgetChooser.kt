package works.nessie.chat

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/**
 * Which of a person's widgets one on the Home Screen shows. Android opens it when a widget is added, before
 * version 12, and from the settings of a widget that is there.
 */
class HomeWidgetChooser : ComponentActivity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val widget = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val answer = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget)
        setResult(Activity.RESULT_CANCELED, answer)
        // Any app can start it, but only one of our own widgets can be chosen for.
        val owner = AppWidgetManager.getInstance(this)?.getAppWidgetInfo(widget)?.provider
        if (owner != ComponentName(this, HomeWidgetProvider::class.java)) return finish()
        enableEdgeToEdge()
        setContent {
            NessieTheme { Choices(widget) { design -> choose(widget, design, answer) } }
        }
    }

    /** Without a choice the widget stays, and asks for a first design itself. */
    private fun choose(widget: Int, design: String?, answer: Intent) {
        if (design != null) HomeWidgetUpdates.choose(this, widget, design)
        setResult(RESULT_OK, answer)
        finish()
    }

    @Composable
    private fun Choices(widget: Int, choose: (String?) -> Unit) {
        val context = LocalContext.current
        val found by produceState<Pair<List<HomeWidgetRecord>, String?>?>(null) {
            value = withContext(Dispatchers.IO) {
                val store = HomeWidgetStore(context)
                store.all() to HomeWidgetUpdates.shown(context, store, widget)?.id
            }
        }
        NessieScreen(
            surface = NessieScreenSurface.Grouped,
            topBar = {
                NessieTopBar(
                    stringResource(R.string.home_widget_choose), leading = NessieBarLeading.Close(::finish))
            },
        ) {
            val (records, shown) = found ?: return@NessieScreen NessieSpinner()
            if (records.isEmpty()) {
                NessieEmptyState(
                    stringResource(R.string.home_widget_empty_title),
                    message = stringResource(R.string.home_widget_empty_detail), icon = NessieIconName.Dashboard,
                ) {
                    NessieButton(
                        stringResource(android.R.string.ok), { choose(null) }, variant = NessieButtonVariant.Primary)
                }
            } else {
                NessieSection {
                    for (record in records) {
                        NessieListRow(
                            record.design.name, subtitle = record.teamName.ifEmpty { null },
                            accessory = NessieRowAccessory.Check.takeIf { record.id == shown },
                            isSelected = record.id == shown,
                        ) { choose(record.id) }
                    }
                }
            }
        }
    }
}
