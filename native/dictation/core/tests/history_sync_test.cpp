#include "nessie_dictation.h"
#undef NDEBUG
#include <cassert>
#include <string>
std::string sync(nd_core *c, const char *action, const char *payload) {
    auto raw = nd_sync(c, action, payload); assert(raw);
    std::string result(raw); nd_free(raw); return result;
}
int main() {
    auto a = nd_open(":memory:", 0), b = nd_open(":memory:", 0); assert(a && b);
    sync(a, "bind", "apple-account-one"); sync(a, "bind", "apple-account-one");
    assert(!nd_sync(a, "bind", "apple-account-two"));
    assert(nd_model_ready(a, 1)); auto token = nd_begin(a, 1, 16000); assert(token);
    assert(nd_complete(a, token, "private dictation"));
    auto records = sync(a, "export", ""); auto record = records.substr(1, records.size() - 2);
    sync(b, "merge", record.c_str()); sync(b, "merge", record.c_str());
    auto again = sync(b, "export", ""); assert(again == records);
    assert(nd_clear_history(b));
    auto deleted = sync(b, "export", ""); assert(deleted.find("private dictation") == std::string::npos);
    auto tombstone = deleted.substr(1, deleted.size() - 2);
    sync(a, "merge", tombstone.c_str()); sync(a, "merge", record.c_str());
    auto history = nd_history(a); assert(std::string(history) == "[]"); nd_free(history);
    // A deletion delivered before its creation still wins.
    auto c = nd_open(":memory:", 0); assert(c);
    sync(c, "merge", tombstone.c_str()); sync(c, "merge", record.c_str());
    history = nd_history(c); assert(std::string(history) == "[]"); nd_free(history);
    assert(!nd_sync(c, "merge", "{}"));
    // With history off, another device's transcript is not stored here.
    auto d = nd_open(":memory:", 0); assert(d && nd_set_history(d, 0));
    sync(d, "merge", record.c_str());
    history = nd_history(d); assert(std::string(history) == "[]"); nd_free(history);
    nd_close(a); nd_close(b); nd_close(c); nd_close(d);
}
