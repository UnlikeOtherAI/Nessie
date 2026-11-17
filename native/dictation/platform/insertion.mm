#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <unistd.h>
extern "C" int nessie_dictation_target() {
    auto app = NSWorkspace.sharedWorkspace.frontmostApplication;
    return app && app.processIdentifier != getpid() ? app.processIdentifier : 0;
}
extern "C" bool nessie_dictation_paste(int target) {
    // Never redirect an insertion after the person changed apps. No permission
    // prompt is triggered here; clipboard/history remain available if denied.
    if (!target || nessie_dictation_target() != target || !AXIsProcessTrusted()) return false;
    auto flags = CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
    if (flags & (kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate)) return false;
    CGEventRef down = CGEventCreateKeyboardEvent(nullptr, 9, true);
    CGEventRef up = CGEventCreateKeyboardEvent(nullptr, 9, false);
    if (!down || !up) { if (down) CFRelease(down); if (up) CFRelease(up); return false; }
    CGEventSetFlags(down, kCGEventFlagMaskCommand); CGEventSetFlags(up, kCGEventFlagMaskCommand);
    CGEventPost(kCGHIDEventTap, down); CGEventPost(kCGHIDEventTap, up);
    CFRelease(down); CFRelease(up);
    return true;
}

// One unmodified key for the phone keyboard, under the same focus/permission rules.
extern "C" bool nessie_dictation_key(int target, uint16_t code) {
    if (!target || nessie_dictation_target() != target || !AXIsProcessTrusted()) return false;
    auto flags = CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
    if (flags & (kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand)) return false;
    CGEventRef down = CGEventCreateKeyboardEvent(nullptr, code, true);
    CGEventRef up = CGEventCreateKeyboardEvent(nullptr, code, false);
    if (!down || !up) { if (down) CFRelease(down); if (up) CFRelease(up); return false; }
    CGEventSetFlags(down, 0); CGEventSetFlags(up, 0);
    CGEventPost(kCGHIDEventTap, down); CGEventPost(kCGHIDEventTap, up);
    CFRelease(down); CFRelease(up);
    return true;
}

// Public AppKit/layer APIs clip the opaque WebView to the pill. No private
// WebKit transparency setting is used, including in the App Store variant.
#import <QuartzCore/QuartzCore.h>
extern "C" bool nessie_dictation_accessibility_allowed() {
    return AXIsProcessTrusted();
}
struct DictationModifierMonitors { id global; id local; };
extern "C" void *nessie_dictation_modifier_start(void *context,
    void (*callback)(void *, uint8_t, uint16_t, bool)) {
    __block DictationModifierMonitors *monitors = nullptr;
    void (^install)(void) = ^{
        auto handler = ^(NSEvent *event) {
            auto flags = event.modifierFlags;
            uint8_t modifiers = ((flags & NSEventModifierFlagOption) ? 1 : 0)
                | ((flags & NSEventModifierFlagShift) ? 2 : 0)
                | ((flags & NSEventModifierFlagControl) ? 4 : 0)
                | ((flags & NSEventModifierFlagCommand) ? 8 : 0)
                | ((flags & NSEventModifierFlagFunction) ? 16 : 0);
            callback(context, modifiers, event.type == NSEventTypeFlagsChanged ? UINT16_MAX : event.keyCode,
                event.type == NSEventTypeKeyDown);
        };
        auto mask = NSEventMaskFlagsChanged | NSEventMaskKeyDown | NSEventMaskKeyUp;
        id global = [NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:handler];
        id local = [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *event) {
            handler(event); return event;
        }];
        if (global && local) monitors = new DictationModifierMonitors{global, local};
        else { if (global) [NSEvent removeMonitor:global]; if (local) [NSEvent removeMonitor:local]; }
    };
    if (NSThread.isMainThread) install(); else dispatch_sync(dispatch_get_main_queue(), install);
    return monitors;
}
extern "C" void nessie_dictation_modifier_stop(void *pointer) {
    auto monitors = static_cast<DictationModifierMonitors *>(pointer);
    void (^remove)(void) = ^{
        [NSEvent removeMonitor:monitors->global]; [NSEvent removeMonitor:monitors->local];
        delete monitors;
    };
    if (NSThread.isMainThread) remove(); else dispatch_sync(dispatch_get_main_queue(), remove);
}
extern "C" void nessie_dictation_round_window(void *pointer) {
    NSWindow *window = (__bridge NSWindow *)pointer;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    window.contentView.wantsLayer = YES;
    window.contentView.layer.cornerRadius = 30;
    window.contentView.layer.masksToBounds = YES;
}
