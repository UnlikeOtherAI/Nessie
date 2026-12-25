package works.nessie.chat

// The words of the native dashboard screens, from the `Dashboards` catalogue: the admin's
// `dashboards` namespace, with `projects.` and `common.` in front of the keys borrowed from those.

/** Localized text with `{{placeholder}}` substitution. */
internal fun PageSession.dashboards(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Dashboards", key, *values)
