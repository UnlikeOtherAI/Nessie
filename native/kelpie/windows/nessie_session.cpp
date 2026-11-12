#include "nessie_session.h"
#include <algorithm>
#include <chrono>
#include <rpc.h>

namespace nessie::kelpie {
namespace {
using Failure = ::kelpie::account::AccountFailure;
long long Now() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
std::string UUID() {
  ::UUID id{};
  if (UuidCreate(&id) != RPC_S_OK) throw Failure(503);
  RPC_CSTR value = nullptr;
  if (UuidToStringA(&id, &value) != RPC_S_OK) throw Failure(503);
  std::string text(reinterpret_cast<const char*>(value));
  RpcStringFreeA(&value);
  return text;
}
bool Keys(const Json& value, std::initializer_list<const char*> keys) {
  if (!value.is_object() || value.size() != keys.size()) return false;
  return std::all_of(keys.begin(), keys.end(), [&](const char* key) { return value.contains(key); });
}
}
Grant Grant::Decode(const Json& value) {
  if (!Keys(value, {"issuer", "subject", "session", "accessToken", "expiresAt", "resource"}) ||
      value.at("issuer") != "https://authentication.unlikeotherai.com" ||
      value.at("resource") != "https://api.nessie.works/api/kelpie/connect" || !value.at("expiresAt").is_number_integer()) throw Failure(400);
  Grant grant{value.at("subject").get<std::string>(), value.at("session").get<std::string>(),
              value.at("accessToken").get<std::string>(), value.at("expiresAt").get<long long>()};
  if (grant.subject.empty() || grant.subject.size() > 256 || grant.token.empty() || grant.token.size() > 16'384 ||
      grant.session.size() != 64 || !std::all_of(grant.session.begin(), grant.session.end(), [](char ch) {
        return (ch >= 'a' && ch <= 'f') || (ch >= '0' && ch <= '9');
      }) || grant.expires_at <= Now() || grant.expires_at > Now() + 125'000) throw Failure(400);
  return grant;
}
HostSession::HostSession(Grant grant, std::shared_ptr<Pipe> pipe, std::string nonce)
    : subject_(grant.subject), grant_(std::move(grant)), pipe_(std::move(pipe)), nonce_(std::move(nonce)) {}
HostSession::HostSession(std::string subject, std::string binding, std::shared_ptr<Pipe> pipe, std::string nonce)
    : subject_(std::move(subject)), local_binding_(std::move(binding)), pipe_(std::move(pipe)), nonce_(std::move(nonce)) {}
void HostSession::VerifyOwner(const Grant& grant) {
  ::kelpie::account::AccountTransport transport;
  const auto response = transport.Request("/embedded/kelpie/me", "GET", grant.token);
  if (Json::parse(response.body).at("sub") != grant.subject) throw Failure(401);
}
std::string HostSession::subject() const { return subject_; }
std::string HostSession::session_id() const {
  std::lock_guard lock(mutex_);
  return local_binding_.empty() ? (grant_ ? grant_->session : "") : local_binding_;
}
std::shared_ptr<::kelpie::account::HostSession> HostSession::Provider() {
  auto provider = std::make_shared<::kelpie::account::HostSession>();
  const auto owner = shared_from_this();
  provider->state = [owner] {
    std::lock_guard lock(owner->mutex_);
    return owner->retired_ || !owner->grant_ ? ::kelpie::account::HostSessionState{} : ::kelpie::account::HostSessionState{owner->grant_->subject, owner->grant_->session};
  };
  provider->request = [owner](const auto& path, const auto& method, const auto& body, const auto& version) {
    return owner->Request(path, method, body, version);
  };
  provider->sign_in = [owner] { owner->Emit("signIn"); };
  provider->sign_out = [owner] { owner->Emit("signOut"); };
  return provider;
}
void HostSession::Accept(Grant grant, const std::string& request, Authority& authority, Authority::Epoch epoch,
                         const Verify& verify) {
  unsigned attempt;
  if (!authority.WithCurrent(epoch, [&] {
    std::lock_guard lock(mutex_);
    if (retired_ || grant.subject != subject_) throw Failure(401);
    attempt = generation_;
  })) throw Failure(409);
  verify(grant);
  if (!authority.WithCurrent(epoch, [&] {
    std::lock_guard lock(mutex_);
    if (retired_ || generation_ != attempt || (!request.empty() && pending_ != request)) throw Failure(401);
    if (!grant_ || grant.session != grant_->session) ++generation_;
    grant_ = std::move(grant);
    pending_.clear(); rejected_ = 0; changed_.notify_all();
  })) throw Failure(409);
}
void HostSession::Reject(const std::string& request, int status) {
  {
    std::lock_guard lock(mutex_);
    if (request != pending_) return;
    pending_.clear(); rejected_ = status; changed_.notify_all();
  }
  if (status == 401 || status == 403) Deauthorize();
}
bool HostSession::authorized() const {
  std::lock_guard lock(mutex_);
  return !retired_ && grant_ && grant_->expires_at > Now();
}
void HostSession::Deauthorize() {
  std::vector<std::shared_ptr<::kelpie::account::AccountTransport>> active;
  { std::lock_guard lock(mutex_); grant_.reset(); ++generation_; active = active_; pending_.clear(); rejected_ = 401; changed_.notify_all(); }
  for (const auto& transport : active) transport->Cancel();
}
void HostSession::Retire() {
  { std::lock_guard lock(mutex_); retired_ = true; }
  Deauthorize();
}
void HostSession::Emit(const std::string& action) {
  std::lock_guard lock(mutex_);
  if (!retired_) pipe_->Send({{"event", "request"}, {"message", {{"protocolVersion", 1}, {"nonce", nonce_},
      {"requestId", UUID()}, {"session", local_binding_.empty() ? (grant_ ? grant_->session : "") : local_binding_}, {"action", action}}}});
}
Grant HostSession::Current(bool force) {
  std::unique_lock lock(mutex_);
  if (retired_) throw Failure(401);
  if (!grant_) throw Failure(503);
  if (!force && grant_->expires_at > Now() + 15'000) return *grant_;
  if (pending_.empty()) {
    pending_ = UUID(); rejected_ = 0;
    pipe_->Send({{"event", "request"}, {"message", {{"protocolVersion", 1}, {"nonce", nonce_},
        {"requestId", pending_}, {"session", local_binding_.empty() ? grant_->session : local_binding_}, {"action", "session"}}}});
  }
  if (!changed_.wait_for(lock, std::chrono::seconds(15), [&] { return retired_ || pending_.empty(); })) {
    pending_.clear(); rejected_ = 504; changed_.notify_all();
  }
  if (retired_) throw Failure(401);
  if (rejected_) throw Failure(rejected_);
  if (!grant_ || grant_->expires_at <= Now()) throw Failure(401);
  return *grant_;
}
::kelpie::account::AccountResponse HostSession::Request(const std::string& path, const std::string& method,
    const std::string& body, const std::string& version) {
  std::string route;
  if (method == "GET" && path == "/oauth/me") route = "/embedded/kelpie/me";
  else if (method == "GET" && path == "/oauth/me/avatar") route = "/embedded/kelpie/me/avatar";
  else if ((method == "GET" || method == "PUT") && path == "/oauth/me/settings/browser/bookmarks") route = "/embedded/kelpie/me/settings/browser/bookmarks";
  else if (method == "POST" && path == "/oauth/kelpie/connect" && Json::parse(body) == Json{{"resource", "https://api.nessie.works/api/kelpie/connect"}}) route = "/embedded/kelpie/connect";
  else throw Failure(403);
  if (body.size() > 1'048'576) throw Failure(400);
  auto grant = Current(false);
  for (int retry = 0; retry < 2; ++retry) {
    const auto transport = std::make_shared<::kelpie::account::AccountTransport>();
    unsigned attempt;
    { std::lock_guard lock(mutex_); if (retired_ || !grant_ || grant.session != grant_->session) throw Failure(401); attempt = generation_; active_.push_back(transport); }
    const auto remove = [&] { std::lock_guard lock(mutex_); std::erase(active_, transport); };
    try {
      auto response = transport->Request(route, method, grant.token, body, version);
      remove();
      std::lock_guard lock(mutex_);
      if (retired_ || generation_ != attempt) throw Failure(401);
      return response;
    } catch (const Failure& error) {
      remove();
      { std::lock_guard lock(mutex_); if (retired_ || generation_ != attempt) throw Failure(401); }
      if (error.status != 401 || retry) throw;
      grant = Current(true);
    } catch (...) { remove(); throw; }
  }
  throw Failure(503);
}
}
