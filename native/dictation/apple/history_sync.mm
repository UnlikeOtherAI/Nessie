#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
#endif
#include "history_sync.h"
#include "nessie_dictation.h"

@interface NDHistorySync : NSObject
@property(nonatomic) nd_core *core;
@property(nonatomic, strong) id boundToken;
@property(nonatomic, strong) NSMetadataQuery *query;
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic, strong) NSURL *root;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(atomic, copy) NSString *status;
@property(atomic) BOOL stopped;
@property(atomic) BOOL paused;
@property(atomic) BOOL running;
@property(atomic) BOOL gathered;
- (void)start;
- (void)schedule;
@end
@implementation NDHistorySync
- (void)dealloc { if (_core) nd_close(_core); }
- (id)storedToken {
    char *raw = nd_sync(self.core, "account", "");
    if (!raw) return nil;
    NSData *json = [[NSString stringWithUTF8String:raw] dataUsingEncoding:NSUTF8StringEncoding]; nd_free(raw);
    NSString *encoded = [NSJSONSerialization JSONObjectWithData:json options:NSJSONReadingFragmentsAllowed error:nil];
    if (![encoded isKindOfClass:NSString.class] || !encoded.length) return nil;
    NSData *archive = [[NSData alloc] initWithBase64EncodedString:encoded options:0];
    if (!archive) return nil;
    @try {
        // Apple's opaque identity token promises NSCoding, not NSSecureCoding.
        // The archive is local-only, atomically bound once, and never read from iCloud files.
        NSKeyedUnarchiver *decoder = [[NSKeyedUnarchiver alloc] initForReadingFromData:archive error:nil];
        decoder.requiresSecureCoding = NO;
        id token = [decoder decodeObjectForKey:NSKeyedArchiveRootObjectKey];
        [decoder finishDecoding];
        return token;
    } @catch (NSException *) { return nil; }
}
- (BOOL)bindAccount {
    id token = NSFileManager.defaultManager.ubiquityIdentityToken;
    if (!token) { self.status = @"icloud_signed_out"; return NO; }
    if (!self.boundToken) self.boundToken = [self storedToken];
    if (!self.boundToken) {
        NSData *data = [NSKeyedArchiver archivedDataWithRootObject:token requiringSecureCoding:NO error:nil];
        if (!data) { self.status = @"icloud_error"; return NO; }
        NSString *encoded = [data base64EncodedStringWithOptions:0];
        char *bound = nd_sync(self.core, "bind", encoded.UTF8String);
        nd_free(bound);
        // A concurrent host may have bound an equivalent token with different archive bytes.
        self.boundToken = [self storedToken];
    }
    if (![self.boundToken isEqual:token]) { self.status = @"icloud_account_changed"; return NO; }
    return YES;
}
- (void)armTimer {
    if (self.stopped || self.paused || self.timer) return;
    __weak NDHistorySync *weak = self;
    self.timer = [NSTimer scheduledTimerWithTimeInterval:10 repeats:YES block:^(NSTimer *) { [weak schedule]; }];
}
#if TARGET_OS_IPHONE
- (void)didEnterBackground {
    self.paused = YES;
    [self.timer invalidate];
    self.timer = nil;
    [self.query disableUpdates];
    [self.query stopQuery];
}
- (void)willEnterForeground {
    if (self.stopped) return;
    self.paused = NO;
    [self armTimer];
    if (self.query) {
        [self.query startQuery];
        [self.query enableUpdates];
    }
    [self schedule];
}
#endif
- (void)start {
    if (self.stopped) return;
    self.queue = dispatch_queue_create("works.nessie.dictation.history", DISPATCH_QUEUE_SERIAL);
    self.status = @"icloud_connecting";
    [self armTimer];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(schedule)
        name:NSUbiquityIdentityDidChangeNotification object:nil];
#if TARGET_OS_IPHONE
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(didEnterBackground)
        name:UIApplicationDidEnterBackgroundNotification object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(willEnterForeground)
        name:UIApplicationWillEnterForegroundNotification object:nil];
#endif
    [self schedule];
}
- (void)installQuery:(NSURL *)root {
    if (self.stopped || self.paused || self.query) return;
    self.query = [NSMetadataQuery new];
    self.query.searchScopes = @[NSMetadataQueryUbiquitousDataScope];
    self.query.predicate = [NSPredicate predicateWithFormat:@"%K BEGINSWITH %@", NSMetadataItemPathKey,
        [root.path stringByAppendingString:@"/"]];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(gatheredNotification:)
        name:NSMetadataQueryDidFinishGatheringNotification object:self.query];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(schedule)
        name:NSMetadataQueryDidUpdateNotification object:self.query];
    [self.query startQuery];
}
- (void)gatheredNotification:(NSNotification *)notification { self.gathered = YES; [self schedule]; }
- (void)schedule {
    if (!NSThread.isMainThread) { dispatch_async(dispatch_get_main_queue(), ^{ [self schedule]; }); return; }
    if (self.stopped || self.paused || self.running) return;
    self.running = YES;
    NSMutableArray<NSURL *> *files = [NSMutableArray array];
    if (self.query) {
        [self.query disableUpdates];
        for (NSMetadataItem *item in self.query.results) {
            NSURL *url = [item valueForAttribute:NSMetadataItemURLKey];
            if (url) [files addObject:url];
        }
        [self.query enableUpdates];
    }
    dispatch_async(self.queue, ^{
        @autoreleasepool {
            [self synchronize:files];
            self.running = NO;
        }
    });
}
- (void)synchronize:(NSArray<NSURL *> *)files {
    if (self.stopped) return;
    if (!NSFileManager.defaultManager.ubiquityIdentityToken) { self.status = @"icloud_signed_out"; return; }
    NSURL *container = [NSFileManager.defaultManager URLForUbiquityContainerIdentifier:@"iCloud.com.unlikeotherai.dictation"];
    if (!container) { self.status = @"icloud_unavailable"; return; }
    if (![self bindAccount]) return;
    NSURL *root = [container URLByAppendingPathComponent:@"DictationHistory" isDirectory:YES];
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtURL:root withIntermediateDirectories:YES attributes:nil error:&error]) {
        self.status = @"icloud_error"; return;
    }
    self.root = root;
    dispatch_async(dispatch_get_main_queue(), ^{ [self installQuery:root]; });
    BOOL pending = NO;
    // One unreadable or foreign record must not stop every later import and export.
    NSUInteger skipped = 0;
    for (NSURL *url in files) {
        if (self.stopped || ![self bindAccount]) return;
        if (![url.URLByDeletingLastPathComponent.path isEqualToString:root.path]) continue;
        NSString *extension = url.pathExtension;
        if (![@[@"json", @"deleted"] containsObject:extension]) continue;
        NSString *download = nil;
        [url getResourceValue:&download forKey:NSURLUbiquitousItemDownloadingStatusKey error:nil];
        if (download && ![download isEqualToString:NSURLUbiquitousItemDownloadingStatusCurrent]) {
            [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:nil]; pending = YES; continue;
        }
        NSNumber *size = nil; [url getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
        if (!size || size.unsignedLongLongValue > 100000) { skipped++; continue; }
        __block NSData *data = nil;
        NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
        [coordinator coordinateReadingItemAtURL:url options:0 error:&error byAccessor:^(NSURL *path) {
            data = [NSData dataWithContentsOfURL:path];
        }];
        NSDictionary *record = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if (![record isKindOfClass:NSDictionary.class] || ![record[@"id"] isEqual:url.lastPathComponent.stringByDeletingPathExtension]
            || ([extension isEqual:@"deleted"] != [record[@"deleted"] isEqual:@1])) {
            skipped++; continue;
        }
        NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        char *merged = json ? nd_sync(self.core, "merge", json.UTF8String) : nullptr;
        if (!merged) { skipped++; continue; } nd_free(merged);
    }
    if (self.stopped || ![self bindAccount]) return;
    char *json = nd_sync(self.core, "export", "");
    if (!json) { self.status = @"icloud_error"; return; }
    NSData *encoded = [[NSString stringWithUTF8String:json] dataUsingEncoding:NSUTF8StringEncoding]; nd_free(json);
    NSArray *records = [NSJSONSerialization JSONObjectWithData:encoded options:0 error:nil];
    for (NSDictionary *record in records) {
        if (self.stopped || ![self bindAccount]) return;
        NSString *suffix = [record[@"deleted"] isEqual:@1] ? @"deleted" : @"json";
        NSURL *url = [root URLByAppendingPathComponent:[NSString stringWithFormat:@"%@.%@", record[@"id"], suffix]];
        if (![NSFileManager.defaultManager fileExistsAtPath:url.path]) {
            NSData *data = [NSJSONSerialization dataWithJSONObject:record options:0 error:&error];
            NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
            __block BOOL saved = NO;
            [coordinator coordinateWritingItemAtURL:url options:0 error:&error byAccessor:^(NSURL *path) {
                saved = [data writeToURL:path options:NSDataWritingAtomic error:nil];
            }];
            if (!saved) { self.status = @"icloud_error"; return; }
        }
        NSNumber *uploaded = nil;
        [url getResourceValue:&uploaded forKey:NSURLUbiquitousItemIsUploadedKey error:nil];
        if (!uploaded.boolValue) pending = YES;
        if ([suffix isEqual:@"deleted"]) {
            // The tombstone is permanent; remove the obsolete transcript bytes.
            NSURL *live = [root URLByAppendingPathComponent:[record[@"id"] stringByAppendingString:@".json"]];
            if ([NSFileManager.defaultManager fileExistsAtPath:live.path]) {
                NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
                [coordinator coordinateWritingItemAtURL:live options:NSFileCoordinatorWritingForDeleting error:&error
                    byAccessor:^(NSURL *path) { [NSFileManager.defaultManager removeItemAtURL:path error:nil]; }];
            }
        }
    }
    // Skipped records are retried next pass; a partial download completes later.
    if (skipped) NSLog(@"Nessie Dictation: skipped %lu unreadable iCloud history records", (unsigned long)skipped);
    // Never report "up to date" while some records could not be imported.
    self.status = pending || skipped || !self.gathered ? @"icloud_pending" : @"icloud_ready";
}
@end
extern "C" void *nd_cloud_start(const char *path) {
    NDHistorySync *sync = [NDHistorySync new];
    sync.core = nd_open(path, 0);
    if (!sync.core) return nullptr;
    dispatch_async(dispatch_get_main_queue(), ^{ [sync start]; });
    return (__bridge_retained void *)sync;
}
extern "C" void nd_cloud_stop(void *handle) {
    if (!handle) return;
    NDHistorySync *sync = (__bridge_transfer NDHistorySync *)handle;
    sync.stopped = YES;
    dispatch_async(dispatch_get_main_queue(), ^{
        [sync.timer invalidate]; sync.timer = nil;
        [sync.query stopQuery]; sync.query = nil;
        [[NSNotificationCenter defaultCenter] removeObserver:sync];
    });
}
extern "C" char *nd_cloud_status(void *handle) {
    if (!handle) return nd_copy_text("icloud_unavailable");
    return nd_copy_text([((__bridge NDHistorySync *)handle).status ?: @"icloud_connecting" UTF8String]);
}
