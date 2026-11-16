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
extern "C" void nessie_dictation_round_window(void *pointer) {
    NSWindow *window = (__bridge NSWindow *)pointer;
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    window.contentView.wantsLayer = YES;
    window.contentView.layer.cornerRadius = 30;
    window.contentView.layer.masksToBounds = YES;
}
