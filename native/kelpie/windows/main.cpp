#include "kelpie/browser.h"
#include "nessie_session.h"
#include <algorithm>
#include <atomic>
#include <commctrl.h>
#include <deque>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <thread>

namespace nessie::kelpie {
namespace {
using Failure = ::kelpie::account::AccountFailure;
bool UUID(const std::string& value) {
  if (value.size() != 36) return false;
  for (std::size_t index = 0; index < value.size(); ++index) {
    const char ch = value[index];
    if (index == 8 || index == 13 || index == 18 || index == 23) { if (ch != '-') return false; }
    else if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F'))) return false;
  }
  return true;
}
std::filesystem::path Profile(const std::string& subject) {
  PWSTR root = nullptr;
  if (SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_CREATE, nullptr, &root) != S_OK) throw Failure(503);
  const auto path = std::filesystem::path(root) / "Nessie" / "Kelpie" / "profiles" /
      ::kelpie::account::AccountChallenge(Json::array({"https://authentication.unlikeotherai.com", subject}).dump());
  CoTaskMemFree(root);
  return path;
}
class Host {
 public:
  struct OpenRequest { std::string id; bool present; };
  explicit Host(std::shared_ptr<Pipe> channel) : pipe(std::move(channel)) {}
  ~Host() { Stop(); }
  void Start() {
    reader = std::thread([this] { Read(); });
    account_worker = std::thread([this] { Work(); });
  }
  void Retire() {
    retired = true;
    std::shared_ptr<HostSession> current;
    { std::lock_guard lock(owner_mutex); current = owner; }
    if (current) current->Retire();
    changed.notify_all();
  }
  void Stop() {
    Retire();
    if (reader.joinable()) { CancelSynchronousIo(reader.native_handle()); reader.join(); }
    if (account_worker.joinable()) account_worker.join();
  }
  std::deque<OpenRequest> OpenRequests() {
    std::lock_guard lock(queue_mutex);
    std::deque<OpenRequest> result;
    std::swap(result, opens);
    return result;
  }
  std::shared_ptr<HostSession> Owner() { std::lock_guard lock(owner_mutex); return owner; }
  void Result(const std::string& id, int status) { pipe->Send({{"event", "result"}, {"requestId", id}, {"status", status}}); }
  void Connected(const std::string& id, const std::string& installation) {
    if (auto current = Owner()) pipe->Send({{"event", "request"}, {"message", {
      {"protocolVersion", 1}, {"nonce", nonce}, {"requestId", id}, {"session", current->session_id()},
      {"action", "connection"}, {"installationId", installation}}}});
  }
  const std::shared_ptr<Pipe> pipe;
  std::atomic<bool> retired{false};
 private:
  void Read() {
    Json message;
    while (!retired && pipe->Read(&message)) {
      std::string id;
      try {
        id = message.at("requestId").get<std::string>();
        const auto supplied = message.at("nonce").get<std::string>();
        if (!UUID(id) || !UUID(supplied) || message.at("type") != "nessie:kelpie" || message.at("protocolVersion") != 1) throw Failure(400);
        if (nonce.empty()) nonce = supplied;
        if (supplied != nonce) throw Failure(401);
        const auto action = message.at("action").get<std::string>();
        const std::size_t count = action == "retire" || action == "deauthorize" ? 5 : 6;
        if (message.size() != count) throw Failure(400);
        if (action == "retire") { Retire(); Result(id, 0); break; }
        if (action == "deauthorize") { if (auto current = Owner()) current->Deauthorize(); Result(id, 0); continue; }
        if (action != "open" && action != "openLocal" && action != "prepareLocal" && action != "session" && action != "authorize" && action != "reject") throw Failure(400);
        { std::lock_guard lock(queue_mutex); if (commands.size() >= 8) throw Failure(429); commands.push_back(std::move(message)); }
        changed.notify_all();
      } catch (const Failure& error) { if (UUID(id)) Result(id, error.status); }
      catch (...) { if (UUID(id)) Result(id, 400); }
    }
    Retire();
  }
  void Work() {
    while (!retired) {
      Json message;
      {
        std::unique_lock lock(queue_mutex);
        changed.wait(lock, [this] { return retired || !commands.empty(); });
        if (retired) return;
        message = std::move(commands.front()); commands.pop_front();
      }
      const auto id = message.at("requestId").get<std::string>();
      try {
        auto current = Owner();
        const auto action = message.at("action").get<std::string>();
        if (action == "openLocal" || action == "prepareLocal") {
          const auto& profile = message.at("profile");
          if (!profile.is_object() || !profile.contains("subject") || !profile.contains("session") ||
              profile.size() != (profile.contains("accountLabel") ? 3u : 2u)) throw Failure(400);
          const auto subject = profile.at("subject").get<std::string>();
          const auto binding = profile.at("session").get<std::string>();
          const auto label = profile.value("accountLabel", std::string("UnlikeOtherAI"));
          if (label.empty() || label.size() > 512) throw Failure(400);
          if (subject.empty() || subject.size() > 256 || binding.size() != 64 || !std::all_of(binding.begin(), binding.end(), [](char ch) {
            return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
          })) throw Failure(400);
          if (current) {
            if (current->subject() != subject || current->local_binding() != binding) throw Failure(401);
          } else {
            current = std::make_shared<HostSession>(subject, binding, pipe, nonce, label);
            std::lock_guard lock(owner_mutex); if (retired) throw Failure(401); owner = current;
          }
          std::lock_guard lock(queue_mutex); opens.push_back({id, action == "openLocal"}); continue;
        } else if (action == "reject") {
          const auto status = message.at("status").get<int>();
          if (status < 400 || status > 599) throw Failure(400);
          if (current) current->Reject(id, status);
        } else {
          auto grant = Grant::Decode(message.at("grant"));
          if (current) current->Accept(std::move(grant), action == "session" ? id : "");
          else {
            if (action != "open") throw Failure(401);
            HostSession::VerifyOwner(grant);
            current = std::make_shared<HostSession>(std::move(grant), pipe, nonce);
            { std::lock_guard lock(owner_mutex); if (retired) throw Failure(401); owner = current; }
          }
          if (retired) { current->Retire(); throw Failure(401); }
          if (action == "open") { std::lock_guard lock(queue_mutex); opens.push_back({id, true}); continue; }
        }
        Result(id, 0);
      } catch (const Failure& error) { Result(id, error.status); }
      catch (...) { Result(id, 503); }
    }
  }
  std::string nonce;
  std::mutex queue_mutex, owner_mutex;
  std::condition_variable changed;
  std::deque<Json> commands;
  std::deque<OpenRequest> opens;
  std::shared_ptr<HostSession> owner;
  std::thread reader, account_worker;
};

bool PresentBrowser(HWND window) {
  if (!IsWindow(window)) return false;
  ShowWindow(window, IsIconic(window) ? SW_RESTORE : SW_SHOW);
  SetForegroundWindow(window);
  return IsWindowVisible(window) != FALSE;
}

LRESULT CALLBACK BrowserWindowMessage(HWND window, UINT message, WPARAM wparam, LPARAM lparam,
                                      UINT_PTR subclass, DWORD_PTR reference) {
  auto* browser = reinterpret_cast<::kelpie::windows::BrowserSession*>(reference);
  if (message == WM_CLOSE) {
    browser->SetForeground(false);
    ShowWindow(window, SW_HIDE);
    return 0;
  }
  if (message == WM_NCDESTROY) RemoveWindowSubclass(window, BrowserWindowMessage, subclass);
  return DefSubclassProc(window, message, wparam, lparam);
}

int RunHost(HINSTANCE resources, HINSTANCE process, PWSTR, int show, void* sandbox) {
  int count = 0;
  LPWSTR* arguments = CommandLineToArgvW(GetCommandLineW(), &count);
  if (arguments) LocalFree(arguments);
  if (count != 1) return ERROR_INVALID_PARAMETER;
  if (FAILED(SetCurrentProcessExplicitAppUserModelID(L"com.unlikeotherai.nessie.desktop"))) return ERROR_INVALID_DATA;
  auto pipe = std::make_shared<Pipe>();
  if (!pipe->valid()) return ERROR_ACCESS_DENIED;
  Host host(pipe);
  host.Start();
  std::unique_ptr<::kelpie::windows::BrowserSession> browser;
  bool closing = false;
  while (true) {
    MSG message{};
    while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
      if (message.message == WM_QUIT) { host.Retire(); break; }
      if (!browser || !browser->ProcessMessage(message)) { TranslateMessage(&message); DispatchMessageW(&message); }
    }
    for (const auto& [id, present] : host.OpenRequests()) {
      if (host.retired) { host.Result(id, 401); continue; }
      try {
        if (!browser) {
          const auto owner = host.Owner();
          if (!owner) throw Failure(401);
          ::kelpie::windows::BrowserConfiguration config;
          config.hosted = true;
          config.local_control_enabled = false;
          config.host_version = NESSIE_APP_VERSION;
          config.uoa_session = owner->Provider();
          config.host_account_label = owner->account_label();
          config.present_window = [&host, owner](HWND window) {
            return !host.retired && owner->authorized() && PresentBrowser(window);
          };
          config.profile_dir = Profile(owner->subject());
          config.profile_dir_overridden = true;
          config.port = 0; config.port_overridden = true;
          config.width = 1200; config.height = 850;
          config.sandbox_info = sandbox;
          config.cef_process_instance = process;
          browser = std::make_unique<::kelpie::windows::BrowserSession>(resources, std::move(config));
          if (!browser->Start(present ? show : SW_HIDE)) { host.Retire(); throw Failure(503); }
          if (!SetWindowSubclass(browser->window(), BrowserWindowMessage, 1, reinterpret_cast<DWORD_PTR>(browser.get()))) {
            host.Retire(); throw Failure(503);
          }
        }
        if (host.retired) { host.Result(id, 401); continue; }
        if (present && !PresentBrowser(browser->window())) throw Failure(503);
        host.Connected(id, browser->connection_installation_id());
        host.Result(id, 0);
      } catch (const Failure& error) { host.Result(id, error.status); }
      catch (...) { host.Result(id, 503); host.Retire(); }
    }
    if (browser) {
      if (!host.retired && browser->IsClosing()) host.Retire();
      if (host.retired && !closing) { closing = true; browser->RequestClose(); }
      const auto owner = host.Owner();
      browser->SetForeground(!host.retired && owner && owner->authorized() && IsWindowVisible(browser->window()));
      browser->Tick();
      if (browser->IsClosed()) { host.Retire(); browser.reset(); break; }
    } else if (host.retired) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  pipe->Send({{"event", "closed"}});
  host.Stop();
  return 0;
}
}
}
extern "C" __declspec(dllexport) int RunWinMain(HINSTANCE instance, LPWSTR command_line,
    int show, void* sandbox, cef_version_info_t* version) {
  return ::kelpie::windows::BootstrapBrowserHost(instance, command_line, show, sandbox, version, &nessie::kelpie::RunHost);
}
