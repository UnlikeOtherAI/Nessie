#include "nessie_session.h"
#include <cassert>

int main() {
  using nessie::kelpie::HostSession;
  auto local = std::make_shared<HostSession>("local-profile", std::string(64, 'b'), nullptr,
      "10000000-0000-4000-8000-000000000001", "Person A");
  const auto provider = local->Provider();
  assert(local->subject() == "local-profile" && !local->authorized());
  assert(local->account_label() == "Person A");
  assert(provider->state().subject.empty() && provider->state().epoch.empty());
  try {
    provider->request("/oauth/me", "GET", "", "");
    assert(false && "A local profile must never send an authenticated account request");
  } catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 503); }
  try {
    local->Accept({"another-person", std::string(64, 'a'), "synthetic", 0}, "");
    assert(false && "A replacement grant must match the selected local profile");
  } catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 401); }
  local->Deauthorize();
  assert(local->subject() == "local-profile" && local->local_binding() == std::string(64, 'b'));
  assert(!local->authorized() && provider->state().subject.empty());
  local->Retire();
  try { provider->request("/oauth/me", "GET", "", ""); assert(false); }
  catch (const ::kelpie::account::AccountFailure& error) { assert(error.status == 401); }
}
