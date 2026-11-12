#include "nessie_session.h"
#include <cassert>
#include <chrono>
#include <future>
#include <limits>
#include <thread>

namespace {
using nessie::kelpie::Authority;
using nessie::kelpie::Grant;
using nessie::kelpie::HostSession;
using Failure = ::kelpie::account::AccountFailure;
const Grant grant{"local-profile", std::string(64, 'a'), "synthetic", std::numeric_limits<long long>::max()};
const auto verified = [](const Grant&) {};

void QueuedAuthorization() {
  Authority authority;
  auto local = std::make_shared<HostSession>("local-profile", std::string(64, 'b'), nullptr, "nonce");
  assert(authority.Ingress(0, [] {}));
  // Queue grant work at generation zero, then acknowledge withdrawal before it starts.
  assert(authority.Ingress(1, [&] { local->Deauthorize(); }));
  bool verified_old = false;
  try {
    local->Accept(grant, "", authority, 0, [&](const Grant&) { verified_old = true; });
    assert(false);
  } catch (const Failure& error) { assert(error.status == 409); }
  assert(!verified_old && !local->authorized());
  assert(local->local_binding() == std::string(64, 'b'));
  local->Accept(grant, "", authority, 1, verified);
  assert(local->authorized());
  // A delayed deauthorize at the same ingress epoch must not revoke newer work.
  assert(authority.Ingress(1, [&] { local->Deauthorize(); }));
  assert(local->authorized());
  assert(!authority.Ingress(0, [&] { local->Deauthorize(); }));
  assert(local->authorized());
}

void InFlightAuthorization() {
  Authority authority;
  auto local = std::make_shared<HostSession>("local-profile", std::string(64, 'b'), nullptr, "nonce");
  std::promise<void> started, release;
  auto resume = release.get_future();
  bool rejected = false;
  std::thread worker([&] {
    try {
      local->Accept(grant, "", authority, 0, [&](const Grant&) { started.set_value(); resume.wait(); });
    } catch (const Failure& error) { rejected = error.status == 409; }
  });
  assert(started.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
  assert(authority.Ingress(1, [&] { local->Deauthorize(); }));
  assert(!local->authorized());
  release.set_value(); worker.join();
  assert(rejected && !local->authorized());
}

void FirstOwnerPublication() {
  Authority authority;
  std::shared_ptr<HostSession> owner;
  std::promise<void> started, release;
  auto resume = release.get_future();
  bool accepted = true;
  std::thread worker([&] {
    accepted = authority.VerifyAndPublish(0, [&] { started.set_value(); resume.wait(); }, [&] {
      owner = std::make_shared<HostSession>(grant, nullptr, "nonce");
    });
  });
  assert(started.get_future().wait_for(std::chrono::seconds(5)) == std::future_status::ready);
  assert(authority.Ingress(1, [&] { if (owner) owner->Deauthorize(); }));
  release.set_value(); worker.join();
  assert(!accepted && !owner);
  authority.Retire([&] { if (owner) owner->Retire(); });
  assert(!authority.VerifyAndPublish(1, [] {}, [&] {
    owner = std::make_shared<HostSession>(grant, nullptr, "nonce");
  }));
}
}

int main() {
  QueuedAuthorization(); InFlightAuthorization(); FirstOwnerPublication();
  using nessie::kelpie::HostSession;
  nessie::kelpie::Authority authority;
  auto local = std::make_shared<HostSession>("local-profile", std::string(64, 'b'), nullptr,
      "10000000-0000-4000-8000-000000000001");
  const auto provider = local->Provider();
  assert(local->subject() == "local-profile" && !local->authorized());
  assert(provider->state().subject.empty() && provider->state().epoch.empty());
  try {
    provider->request("/oauth/me", "GET", "", "");
    assert(false && "A local profile must never send an authenticated account request");
  } catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 503); }
  try {
    local->Accept({"another-person", std::string(64, 'a'), "synthetic", 0}, "", authority, 0);
    assert(false && "A replacement grant must match the selected local profile");
  } catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 401); }
  local->Deauthorize();
  assert(local->subject() == "local-profile" && local->local_binding() == std::string(64, 'b'));
  assert(!local->authorized() && provider->state().subject.empty());
  local->Retire();
  try { provider->request("/oauth/me", "GET", "", ""); assert(false); }
  catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 401); }
}
