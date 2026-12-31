package works.nessie.chat

import android.content.Context

/** Which design each widget on the Home Screen shows. */
internal class HomeWidgetPlaces(context: Context) {
    private val kept =
        context.applicationContext.getSharedPreferences("nessie-home-widget-places", Context.MODE_PRIVATE)

    fun chosen(widget: Int): String? = kept.getString(widget.toString(), null)

    fun choose(widget: Int, design: String) = kept.edit().putString(widget.toString(), design).apply()

    fun forget(widgets: IntArray) = kept.edit().apply { widgets.forEach { remove(it.toString()) } }.apply()

    /** The phone was restored from another, and its widgets have new numbers. */
    fun renumber(before: IntArray, after: IntArray) {
        val designs = before.map(::chosen)
        val change = kept.edit()
        before.forEach { change.remove(it.toString()) }
        for ((widget, design) in after.zip(designs)) {
            if (design != null) change.putString(widget.toString(), design)
        }
        change.apply()
    }
}
