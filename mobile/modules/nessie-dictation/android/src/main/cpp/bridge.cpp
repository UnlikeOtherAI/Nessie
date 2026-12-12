#include <jni.h>
#include "nessie_dictation_dispatch.h"
#include <mutex>
#include <string>
static std::mutex mutex;
static nd_core *core = nullptr;
static std::string utf8(JNIEnv *env, jstring value) {
    auto stringClass = env->FindClass("java/lang/String");
    auto method = env->GetMethodID(stringClass, "getBytes", "(Ljava/lang/String;)[B");
    auto bytes = static_cast<jbyteArray>(env->CallObjectMethod(value, method, env->NewStringUTF("UTF-8")));
    std::string result(static_cast<size_t>(env->GetArrayLength(bytes)), '\0');
    env->GetByteArrayRegion(bytes, 0, env->GetArrayLength(bytes), reinterpret_cast<jbyte *>(result.data()));
    return result;
}
static jstring output(JNIEnv *env, char *result) {
    if (!result) {
        env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), "dictation_core"); return nullptr;
    }
    auto bytes = env->NewByteArray(static_cast<jsize>(std::char_traits<char>::length(result)));
    env->SetByteArrayRegion(bytes, 0, env->GetArrayLength(bytes), reinterpret_cast<const jbyte *>(result));
    nd_free(result);
    auto stringClass = env->FindClass("java/lang/String");
    auto constructor = env->GetMethodID(stringClass, "<init>", "([BLjava/lang/String;)V");
    return static_cast<jstring>(env->NewObject(stringClass, constructor, bytes, env->NewStringUTF("UTF-8")));
}
extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_nessiedictation_DictationCore_request(JNIEnv *env, jobject, jstring path, jstring action, jstring value, jstring session) {
    std::lock_guard<std::mutex> guard(mutex);
    if (!core) core = nd_open(utf8(env, path).c_str(), 0);
    return output(env, nd_request(core, utf8(env, action).c_str(), utf8(env, value).c_str(), utf8(env, session).c_str()));
}
extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_nessiedictation_DictationCore_history(JNIEnv *env, jobject, jstring path) {
    auto reader = nd_open(utf8(env, path).c_str(), 1);
    auto result = nd_history(reader);
    nd_close(reader);
    return output(env, result);
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_nessiedictation_DictationCore_settings(JNIEnv *env, jobject, jstring path) {
    auto reader = nd_open(utf8(env, path).c_str(), 1);
    auto result = nd_settings(reader);
    nd_close(reader);
    return output(env, result);
}
