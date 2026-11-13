package expo.modules.nessiedictation

object DictationCore {
    init { System.loadLibrary("nessie_dictation") }
    external fun settings(path: String): String
    external fun history(path: String): String
    external fun request(path: String, action: String, value: String, session: String): String
}
