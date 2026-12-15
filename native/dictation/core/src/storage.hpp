#pragma once
#include "nessie_dictation.h"
#include <sqlite3.h>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <stdexcept>
#include <string>

struct nd_core {
    sqlite3 *db = nullptr;
    std::mutex mutex;
    bool ready = false;
    nd_session active = 0;
    nd_session generation = 0;
    bool readonly = false;
    std::string error;
};
namespace nd {
char *copy(const std::string &value);
void execute(sqlite3 *db, const char *sql);
struct Statement {
    sqlite3_stmt *value = nullptr;
    Statement(sqlite3 *db, const char *sql);
    ~Statement();
    void bind(int index, const char *text);
    void done();
};
std::string setting(nd_core *c, const char *key);
void set(nd_core *c, const char *key, const char *value);
std::string quote(const std::string &value);
std::string apply_dictionary(nd_core *c, const std::string &text);
template<class F> int guard(nd_core *c, F action) {
    if (!c) return 0;
    std::lock_guard<std::mutex> lock(c->mutex);
    try { c->error.clear(); action(); return 1; }
    catch (const std::exception &e) { c->error = e.what(); return 0; }
    catch (...) { c->error = "runtime"; return 0; }
}
}
