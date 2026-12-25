package android.net

/** The one call addresses are built with, as the platform's own class does it. Unit tests have no Android to ask. */
class Uri private constructor() {
    companion object {
        @JvmStatic fun encode(value: String): String =
            java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20").replace("%7E", "~")
    }
}
