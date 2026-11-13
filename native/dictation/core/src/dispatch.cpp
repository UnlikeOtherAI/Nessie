#include "nessie_dictation_dispatch.h"
#include <cstdlib>
#include <cstring>
#include <string>
extern "C" char *nd_request(nd_core *core, const char *action, const char *value) {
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
        char *end = nullptr;
        auto count = std::strtoul(value, &end, 10);
        if (end && *end == '\0') ok = nd_begin(core, count, 16000);
    }
    else if (command == "complete") ok = nd_complete(core, value);
    else if (command == "cancel") ok = nd_cancel(core);
    if (!ok) return nullptr;
    auto result = static_cast<char *>(std::malloc(3));
    if (result) std::memcpy(result, "{}", 3);
    return result;
}
