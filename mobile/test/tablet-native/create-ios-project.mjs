// Generate a standalone, manual-only XCTest UI runner for an already installed shell.
// How to start each journey: README.md beside this file.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SIGN_IN_CODE } from './sign-in.mjs'
const output = resolve(process.argv[2] || '.native-verification/ios-ui')
const project = resolve(output, 'NativeTabletTests.xcodeproj')
await mkdir(resolve(project, 'xcshareddata/xcschemes'), { recursive: true })
const testSources = process.argv.length > 3 ? process.argv.slice(3).map(path => resolve(path))
  : [fileURLToPath(new URL('./NativeTabletTests.swift', import.meta.url))]
const shared = fileURLToPath(new URL('./InstalledAppCase.swift', import.meta.url))
const sources = await Promise.all([shared, ...testSources].map(path => readFile(path, 'utf8')))
await writeFile(resolve(output, 'NativeTabletTests.swift'),
  [...sources, `let fixtureSignInCode = ${JSON.stringify(SIGN_IN_CODE)}\n`].join('\n'))
await writeFile(resolve(project, 'project.pbxproj'), `// !$*UTF8*$!
{
 archiveVersion = 1; objectVersion = 56;
 objects = {
  A00000000000000000000001 = {isa = PBXProject; buildConfigurationList = A00000000000000000000002; compatibilityVersion = "Xcode 14.0"; mainGroup = A00000000000000000000003; targets = (A00000000000000000000004,); };
  A00000000000000000000002 = {isa = XCConfigurationList; buildConfigurations = (A00000000000000000000005,); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug; };
  A00000000000000000000003 = {isa = PBXGroup; children = (A00000000000000000000006,A00000000000000000000007,); sourceTree = "<group>"; };
  A00000000000000000000004 = {isa = PBXNativeTarget; buildConfigurationList = A00000000000000000000008; buildPhases = (A00000000000000000000009,); buildRules = (); dependencies = (); name = NativeTabletTests; productName = NativeTabletTests; productReference = A00000000000000000000007; productType = "com.apple.product-type.bundle.ui-testing"; };
  A00000000000000000000005 = {isa = XCBuildConfiguration; buildSettings = {SDKROOT = iphonesimulator; IPHONEOS_DEPLOYMENT_TARGET = 18.0; SWIFT_VERSION = 5.0; CODE_SIGNING_ALLOWED = NO; }; name = Debug; };
  A00000000000000000000006 = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = NativeTabletTests.swift; sourceTree = "<group>"; };
  A00000000000000000000007 = {isa = PBXFileReference; explicitFileType = wrapper.cfbundle; path = NativeTabletTests.xctest; sourceTree = BUILT_PRODUCTS_DIR; };
  A00000000000000000000008 = {isa = XCConfigurationList; buildConfigurations = (A0000000000000000000000A,); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug; };
  A00000000000000000000009 = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (A0000000000000000000000B,); runOnlyForDeploymentPostprocessing = 0; };
  A0000000000000000000000A = {isa = XCBuildConfiguration; buildSettings = {PRODUCT_BUNDLE_IDENTIFIER = "com.unlikeotherai.nessie.tablet-tests"; PRODUCT_NAME = "$(TARGET_NAME)"; GENERATE_INFOPLIST_FILE = YES; TARGETED_DEVICE_FAMILY = "1,2"; SWIFT_VERSION = 5.0; CODE_SIGNING_ALLOWED = NO; }; name = Debug; };
  A0000000000000000000000B = {isa = PBXBuildFile; fileRef = A00000000000000000000006; };
 }; rootObject = A00000000000000000000001;
}
`)
await writeFile(resolve(project, 'xcshareddata/xcschemes/NativeTabletTests.xcscheme'), `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2700" version="1.3">
 <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="YES"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="A00000000000000000000004" BuildableName="NativeTabletTests.xctest" BlueprintName="NativeTabletTests" ReferencedContainer="container:NativeTabletTests.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction>
 <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables><TestableReference skipped="NO"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="A00000000000000000000004" BuildableName="NativeTabletTests.xctest" BlueprintName="NativeTabletTests" ReferencedContainer="container:NativeTabletTests.xcodeproj"/></TestableReference></Testables></TestAction>
</Scheme>
`)
console.log(project)
