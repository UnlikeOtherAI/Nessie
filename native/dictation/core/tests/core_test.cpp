#include "nessie_dictation.h"
#include <sqlite3.h>
#undef NDEBUG
#include <cassert>
#include <cstring>
#include <filesystem>
#include <string>
#include <thread>
#include <chrono>
int main() {
    auto path = std::filesystem::temp_directory_path() / ("nessie-core-" +
        std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".sqlite3");
    const auto file = path.string();
    auto c = nd_open(file.c_str(), 0);
    assert(c);
    assert(!nd_begin(c, 100, 16000));
    assert(nd_model_ready(c, 1));
    assert(!nd_begin(c, 1, 44100));
    assert(!nd_begin(c, 55 * 16000 + 1, 16000));
    assert(nd_begin(c, 100, 16000));
    assert(!nd_begin(c, 100, 16000));
    assert(nd_cancel(c));
    assert(!nd_complete(c, "cancelled text"));
    assert(nd_begin(c, 100, 16000));
    assert(nd_complete(c, "a \"quoted\" transcript\nsecond line"));
    auto reader = nd_open(file.c_str(), 1);
    assert(reader);
    auto history = nd_history(reader);
    assert(history && std::strstr(history, "\\\"quoted\\\"")); nd_free(history);
    assert(!nd_clear_history(reader));
    assert(nd_set_history(c, 0));
    assert(nd_begin(c, 100, 16000)); assert(nd_complete(c, "not retained"));
    history = nd_history(reader); assert(!std::strstr(history, "not retained")); nd_free(history);
    assert(nd_clear_history(c));
    history = nd_history(reader); assert(std::strcmp(history, "[]") == 0); nd_free(history);
    assert(nd_set_history(c, 1));
    auto writer = nd_open(file.c_str(), 0); assert(writer); assert(nd_model_ready(writer, 1));
    std::thread concurrent([&] {
        for (int i = 0; i < 120; ++i) { assert(nd_begin(writer, 100, 16000)); assert(nd_complete(writer, "second writer")); }
    });
    for (int i = 0; i < 120; ++i) { assert(nd_begin(c, 100, 16000)); assert(nd_complete(c, "first writer")); }
    concurrent.join(); nd_close(writer);
    history = nd_history(reader);
    std::string rows(history); nd_free(history);
    size_t count = 0, position = 0;
    while ((position = rows.find("createdAt", position)) != std::string::npos) { ++count; ++position; }
    assert(count == 200);
    const int16_t audio[] = { 1, -1 };
    auto transcript = nd_transcribe(c, audio, 2,
        [](void *, const int16_t *pcm, size_t samples, char **text) -> int {
            assert(samples == 2 && pcm[0] == 1 && pcm[1] == -1);
            *text = nd_copy_text("callback result"); return 1;
        }, nullptr);
    assert(transcript && std::strcmp(transcript, "callback result") == 0); nd_free(transcript);
    assert(nd_set_enabled(c, 0));
    nd_close(c);
    c = nd_open(file.c_str(), 0); assert(c); assert(nd_model_ready(c, 1));
    assert(!nd_begin(c, 100, 16000));
    nd_close(reader); nd_close(c);
    sqlite3 *db; assert(sqlite3_open(file.c_str(), &db) == SQLITE_OK);
    assert(sqlite3_exec(db, "PRAGMA user_version=2", nullptr, nullptr, nullptr) == SQLITE_OK);
    sqlite3_close(db);
    assert(!nd_open(file.c_str(), 0)); // Never overwrite an unknown/newer schema.
    std::filesystem::remove(path);
}
