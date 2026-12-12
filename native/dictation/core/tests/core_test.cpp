#include "nessie_dictation_dispatch.h"
#include <sqlite3.h>
#undef NDEBUG
#include <cassert>
#include <cstring>
#include <filesystem>
#include <string>
#include <thread>
#include <chrono>
#include <future>
// Real overlap: B starts while A's callback is still blocked on another thread.
void stale_callbacks(nd_core *c) {
    for (int invalidate = 0; invalidate < 3; ++invalidate) {
        for (bool success : {false, true}) {
            assert(nd_clear_history(c));
            struct Pending {
                std::promise<nd_session> entered;
                std::promise<void> release;
                bool success;
            } pending{{}, {}, success};
            std::thread old([&] {
                const int16_t pcm[] = {1, -1};
                auto result = nd_transcribe(c, pcm, 2,
                    [](void *context, nd_session token, const int16_t *, size_t, char **text) -> int {
                        auto &call = *static_cast<Pending *>(context);
                        call.entered.set_value(token);
                        call.release.get_future().wait();
                        *text = nd_copy_text("stale A");
                        return call.success;
                    }, &pending);
                assert(!result);
            });
            auto a = pending.entered.get_future().get();
            if (invalidate == 0) assert(nd_cancel(c, a));
            if (invalidate == 1) { assert(nd_set_enabled(c, 0)); assert(nd_set_enabled(c, 1)); }
            if (invalidate == 2) { assert(nd_model_ready(c, 0)); assert(nd_model_ready(c, 1)); }
            auto b = nd_begin(c, 100, 16000); assert(b && b != a);
            assert(!nd_cancel(c, a));
            assert(!nd_cancel(c, 0));
            assert(!nd_complete(c, a, "stale direct A"));
            auto error = nd_error(c); assert(error && std::strcmp(error, "cancelled") == 0);
            pending.release.set_value(); old.join();
            assert(!nd_begin(c, 100, 16000)); // A's failure/cleanup did not release B.
            assert(nd_complete(c, b, "current B"));
            assert(std::strcmp(error, "cancelled") == 0); nd_free(error);
            auto history = nd_history(c);
            assert(history && std::strstr(history, "current B") && !std::strstr(history, "stale"));
            nd_free(history);
        }
    }
}
void bridge_sessions(nd_core *c) {
    assert(nd_clear_history(c));
    auto begin = [&](const char *count) {
        auto value = nd_request(c, "begin", count, ""); assert(value);
        std::string result(value); nd_free(value);
        return result.substr(12, result.size() - 14); // {"session":"<decimal>"}
    };
    auto a = begin("100");
    auto result = nd_request(c, "cancel", "", a.c_str()); assert(result); nd_free(result);
    auto b = begin("100");
    assert(a != b);
    assert(!nd_request(c, "complete", "stale bridge A", a.c_str()));
    assert(!nd_request(c, "cancel", "", a.c_str()));
    for (auto invalid : {"", "0", "-1", "+1", "1trailing", "18446744073709551616"})
        assert(!nd_request(c, "complete", "invalid token", invalid));
    result = nd_request(c, "complete", "bridge B", b.c_str()); assert(result); nd_free(result);
    auto history = nd_history(c);
    assert(history && std::strstr(history, "bridge B") && !std::strstr(history, "stale")); nd_free(history);
}
void system_wide_choice() {
    auto path = std::filesystem::temp_directory_path() / ("nessie-scope-" +
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".sqlite3");
    auto expect = [](nd_core *core, const char *choice) {
        auto settings = nd_settings(core); assert(settings);
        assert(std::strstr(settings, choice));
        assert(std::strstr(settings, "\"enabled\":true")); nd_free(settings);
    };
    auto core = nd_open(path.string().c_str(), 0); assert(core);
    expect(core, "\"systemWide\":null");
    assert(!nd_library(core, "systemWide", "{\"enabled\":\"yes\"}"));
    expect(core, "\"systemWide\":null");
    auto saved = nd_library(core, "systemWide", "{\"enabled\":false}"); assert(saved); nd_free(saved);
    // Declining the global shortcut never disables local recognition.
    assert(nd_model_ready(core, 1));
    auto token = nd_begin(core, 100, 16000); assert(token);
    assert(nd_complete(core, token, "Local-only dictation still works."));
    nd_close(core);
    core = nd_open(path.string().c_str(), 0); assert(core);
    expect(core, "\"systemWide\":false");
    saved = nd_library(core, "systemWide", "{\"enabled\":true}"); assert(saved); nd_free(saved);
    nd_close(core);
    auto reader = nd_open(path.string().c_str(), 1); assert(reader);
    expect(reader, "\"systemWide\":true");
    assert(!nd_library(reader, "systemWide", "{\"enabled\":false}")); nd_close(reader);
    // A pre-feature v6 store remains readable before its writable host updates it.
    sqlite3 *database; assert(sqlite3_open(path.string().c_str(), &database) == SQLITE_OK);
    assert(sqlite3_exec(database, "DELETE FROM settings WHERE key='systemWide'", nullptr, nullptr, nullptr) == SQLITE_OK);
    sqlite3_close(database);
    reader = nd_open(path.string().c_str(), 1); assert(reader);
    expect(reader, "\"systemWide\":null"); nd_close(reader);
    core = nd_open(path.string().c_str(), 0); assert(core);
    expect(core, "\"systemWide\":null");
    auto history = nd_history(core); assert(history && std::strstr(history, "Local-only dictation"));
    nd_free(history); nd_close(core);
    std::filesystem::remove(path);
}
int main() {
    system_wide_choice();
    auto path = std::filesystem::temp_directory_path() / ("nessie-core-" +
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".sqlite3");
    const auto file = path.string();
    auto c = nd_open(file.c_str(), 0);
    assert(c);
    assert(!nd_begin(c, 100, 16000));
    assert(nd_model_ready(c, 1));
    assert(!nd_begin(c, 1, 44100));
    assert(!nd_begin(c, ND_DICTATION_SECONDS * 16000 + 1, 16000));
    { auto hour = nd_begin(c, ND_DICTATION_SECONDS * 16000, 16000); assert(hour); assert(nd_cancel(c, hour)); }
    auto session = nd_begin(c, 100, 16000); assert(session);
    assert(!nd_begin(c, 100, 16000));
    assert(nd_cancel(c, session));
    assert(!nd_complete(c, session, "cancelled text"));
    session = nd_begin(c, 100, 16000); assert(session);
    assert(nd_complete(c, session, "a \"quoted\" transcript\nsecond line"));
    auto reader = nd_open(file.c_str(), 1);
    assert(reader);
    auto history = nd_history(reader);
    assert(history && std::strstr(history, "\\\"quoted\\\"")); nd_free(history);
    assert(!nd_clear_history(reader));
    assert(nd_set_history(c, 0));
    session = nd_begin(c, 100, 16000); assert(session); assert(nd_complete(c, session, "not retained"));
    history = nd_history(reader); assert(!std::strstr(history, "not retained")); nd_free(history);
    assert(nd_clear_history(c));
    history = nd_history(reader); assert(std::strcmp(history, "[]") == 0); nd_free(history);
    assert(nd_set_history(c, 1));
    auto writer = nd_open(file.c_str(), 0); assert(writer); assert(nd_model_ready(writer, 1));
    std::thread concurrent([&] {
        for (int i = 0; i < 120; ++i) { auto token = nd_begin(writer, 100, 16000); assert(token); assert(nd_complete(writer, token, "second writer")); }
    });
    for (int i = 0; i < 120; ++i) { auto token = nd_begin(c, 100, 16000); assert(token); assert(nd_complete(c, token, "first writer")); }
    concurrent.join(); nd_close(writer);
    history = nd_history(reader);
    std::string rows(history); nd_free(history);
    size_t count = 0, position = 0;
    while ((position = rows.find("createdAt", position)) != std::string::npos) { ++count; ++position; }
    assert(count == 200);
    const int16_t audio[] = { 1, -1 };
    auto transcript = nd_transcribe(c, audio, 2,
        [](void *, nd_session token, const int16_t *pcm, size_t samples, char **text) -> int {
            assert(token && samples == 2 && pcm[0] == 1 && pcm[1] == -1);
            *text = nd_copy_text("callback result"); return 1;
        }, nullptr);
    assert(transcript && std::strcmp(transcript, "callback result") == 0); nd_free(transcript);
    stale_callbacks(c);
    bridge_sessions(c);
    assert(nd_set_enabled(c, 0));
    nd_close(c);
    c = nd_open(file.c_str(), 0); assert(c); assert(nd_model_ready(c, 1));
    assert(!nd_begin(c, 100, 16000));
    nd_close(reader); nd_close(c);
    sqlite3 *db; assert(sqlite3_open(file.c_str(), &db) == SQLITE_OK);
    assert(sqlite3_exec(db, "PRAGMA user_version=7", nullptr, nullptr, nullptr) == SQLITE_OK);
    sqlite3_close(db);
    assert(!nd_open(file.c_str(), 0)); // Never overwrite an unknown/newer schema.
    std::filesystem::remove(path);
}
