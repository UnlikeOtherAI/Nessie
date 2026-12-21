package expo.modules.kotlin

/** The standalone page probe has no Expo runtime. Dictation is never connected here. */
internal interface Promise {
    fun resolve(value: String)
    fun reject(code: String, message: String, error: Throwable?)
}
