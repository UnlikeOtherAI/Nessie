#include "nessie_dictation_dispatch.h"
#include "storage.hpp"
#include <charconv>
#include <cstring>
#include <string>
namespace {
bool number(const char *value, uint64_t &result) {
    if (!value || !*value) return false;
    const auto end = value + std::strlen(value);
    const auto parsed = std::from_chars(value, end, result);
    return parsed.ec == std::errc() && parsed.ptr == end;
}
}
extern "C" char *nd_request(nd_core *core, const char *action, const char *value, const char *token) {
    if (!core || !action || !value) return nullptr;
    const std::string command(action);
    if (command == "settings") return nd_settings(core);
    if (command == "history") return nd_history(core);
    int ok = 0;
    if (command == "enable") ok = nd_set_enabled(core, std::strcmp(value, "true") == 0);
    else if (command == "retainHistory") ok = nd_set_history(core, std::strcmp(value, "true") == 0);
    else if (command == "clearHistory") ok = nd_clear_history(core);
    else if (command == "ready") ok = nd_model_ready(core, std::strcmp(value, "true") == 0);
    else if (command == "begin") {
        uint64_t count = 0;
        if (!number(value, count) || count > ND_DICTATION_SECONDS * 16000) return nullptr;
        const auto session = nd_begin(core, static_cast<size_t>(count), 16000);
        if (!session) return nullptr;
        // Decimal strings preserve all 64 bits across JavaScript/native bridges.
        return nd_copy_text(("{\"session\":\"" + std::to_string(session) + "\"}").c_str());
    } else if (command == "complete" || command == "cancel") {
        nd_session session = 0;
        if (!number(token, session) || !session) return nullptr;
        if (command == "complete") {
            char *corrected = nd_complete_transcript(core, session, value);
            if (!corrected) return nullptr;
            const std::string json = "{\"transcript\":" + nd::quote(corrected) + "}";
            nd_free(corrected);
            return nd_copy_text(json.c_str());
        }
        ok = nd_cancel(core, session);
    }
    return ok ? nd_copy_text("{}") : nullptr;
}
