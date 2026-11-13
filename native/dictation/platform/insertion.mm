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
