import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const repositoryDirectory = resolve(
  fileURLToPath(new URL("..", import.meta.url)),
);
const normalizeLineEndings = (text) => text.replace(/\r\n?/g, "\n");
const readWorkflow = async (path) =>
  normalizeLineEndings(await readFile(path, "utf8"));

// The Windows Native check runs in Desktop CI, beside the Linux desktop bundle,
// so a desktop build never holds a server deploy.
const ciWorkflow = await readWorkflow(
  resolve(repositoryDirectory, ".github/workflows/desktop-ci.yml"),
);
const releaseWorkflow = await readWorkflow(
  resolve(repositoryDirectory, ".github/workflows/desktop-windows.yml"),
);
const edgeWorkflow = await readWorkflow(
  resolve(repositoryDirectory, ".github/workflows/windows-edge.yml"),
);
const directDownloadWorkflow = await readWorkflow(
  resolve(repositoryDirectory, ".github/workflows/release.yml"),
);
const desktopInstallerSmoke = await readFile(
  resolve(repositoryDirectory, "desktop/scripts/windows-installer-smoke.ps1"),
  "utf8",
);
const executorInstallerSmoke = await readFile(
  resolve(
    repositoryDirectory,
    "executor/packaging/windows/installer-smoke.ps1",
  ),
  "utf8",
);
const executorCiKernelFixture = await readFile(
  resolve(
    repositoryDirectory,
    "executor/packaging/windows/create-ci-guest-kernel.ps1",
  ),
  "utf8",
);
const executorMsiBuild = await readFile(
  resolve(repositoryDirectory, "executor/packaging/windows/build-msi.mjs"),
  "utf8",
);

const nativeCargoTests = [
  ["Test desktop Rust crate", "desktop/src-tauri/Cargo.toml"],
  ["Test executor native helper crate", "executor/native/Cargo.toml"],
  ["Test Windows provenance crate", "executor/windows-provenance/Cargo.toml"],
  ["Test shared Windows executor runtime", "executor/windows-common/Cargo.toml"],
  ["Test executor service crate", "executor/service-windows/Cargo.toml"],
  ["Test Hyper-V bridge crate", "executor/hyperv-bridge/Cargo.toml"],
  ["Test executor tray crate", "executor/tray-windows/src-tauri/Cargo.toml"],
];
const nativeExitCheck = "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";

function jobBlock(workflow, jobName) {
  const marker = `  ${jobName}:\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `missing ${jobName} job`);
  const remainder = workflow.slice(start + marker.length);
  const nextJob = remainder.search(/\n  [a-z][a-z0-9-]*:\n/);
  return nextJob === -1 ? remainder : remainder.slice(0, nextJob);
}

function stepBlock(job, stepName) {
  const marker = `      - name: ${stepName}\n`;
  const start = job.indexOf(marker);
  assert.notEqual(start, -1, `missing ${stepName} step`);
  const remainder = job.slice(start + marker.length);
  const nextStep = remainder.search(/\n      - name: |\n  [a-z][a-z0-9-]*:\n/);
  return nextStep === -1 ? remainder : remainder.slice(0, nextStep);
}

test("workflow parsing accepts Windows CRLF checkouts", () => {
  const windowsCheckout = ciWorkflow.replaceAll("\n", "\r\n");
  assert.match(
    jobBlock(normalizeLineEndings(windowsCheckout), "windows-native"),
    /name: Windows Native/,
  );
});

test("each Windows-native Cargo test has its own explicit exit-enforcing step", () => {
  const desktopTests = jobBlock(ciWorkflow, "windows-desktop-tests");
  const executorTests = jobBlock(ciWorkflow, "windows-executor-tests");
  for (const job of [desktopTests, executorTests]) {
    assert.match(job, /\n    needs: windows-scope\n/);
    assert.match(job, /RUSTC_WRAPPER: sccache/);
    assert.match(job, /SCCACHE_GHA_ENABLED: "true"/);
  }
  const cargoCommands =
    ciWorkflow.match(/^          cargo test --manifest-path .+$/gm) ?? [];
  assert.equal(cargoCommands.length, nativeCargoTests.length);

  for (const [stepName, manifestPath] of nativeCargoTests) {
    const owningJob = manifestPath.startsWith("desktop/")
      ? desktopTests
      : executorTests;
    const step = stepBlock(owningJob, stepName);
    assert.match(step, /shell: pwsh/);
    assert.match(
      step,
      new RegExp(
        `cargo test --manifest-path ${manifestPath.replaceAll("/", "\\/")}`,
      ),
    );
    assert.ok(
      step.includes(nativeExitCheck),
      `${stepName} must propagate cargo's exit code`,
    );
    assert.equal((step.match(/cargo test --manifest-path/g) ?? []).length, 1);
  }
});

test(
  "the native exit check stops after an earlier failing command",
  {
    skip: process.platform !== "win32",
  },
  () => {
    const result = spawnSync(
      "pwsh",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `& $env:ComSpec '/d' '/c' 'exit 73'; ${nativeExitCheck}; & $env:ComSpec '/d' '/c' 'exit 0'`,
      ],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 73, result.stderr);
  },
);

test("Windows Native builds and smoke-tests unsigned installers without signing", () => {
  const desktopInstaller = jobBlock(ciWorkflow, "windows-desktop-installer");
  const executorMsi = jobBlock(ciWorkflow, "windows-executor-msi");
  const windowsNative = jobBlock(ciWorkflow, "windows-native");
  for (const stepName of [
    "Build unsigned Windows desktop installers",
    "Validate unsigned Windows desktop MSI",
    "Smoke-test unsigned Windows desktop installer",
  ]) {
    assert.notEqual(
      desktopInstaller.indexOf(`      - name: ${stepName}\n`),
      -1,
      stepName,
    );
  }
  for (const stepName of [
    "Run Windows installer-authoring tests",
    "Create verified executor MSI CI kernel fixture",
    "Enable VBScript for MSI validation",
    "Build unsigned Windows executor MSI",
    "Smoke-test unsigned Windows executor MSI",
  ]) {
    assert.notEqual(
      executorMsi.indexOf(`      - name: ${stepName}\n`),
      -1,
      stepName,
    );
  }
  for (const job of [desktopInstaller, executorMsi]) {
    assert.match(job, /\n    needs: windows-scope\n/);
    assert.match(job, /CARGO_PROFILE_RELEASE_DEBUG: "0"/);
    assert.match(job, /RUSTC_WRAPPER: sccache/);
  }
  assert.match(desktopInstaller, /wix msi validate/);
  assert.match(desktopInstaller, /desktop\/scripts\/windows-installer-smoke\.ps1/);
  assert.match(
    executorMsi,
    /executor\/packaging\/windows\/installer-smoke\.ps1/,
  );
  assert.match(
    executorMsi,
    /create-ci-guest-kernel\.ps1 -OutputPath \$fixturePath/,
  );
  assert.match(executorMsi, /node executor\/packaging\/windows\/build-msi\.mjs/);
  assert.match(executorMsiBuild, /'msi', 'validate'/);
  assert.match(
    executorCiKernelFixture,
    /intentionally not a bootable kernel/,
  );
  assert.match(
    executorCiKernelFixture,
    /\$expectedSha256 = '[0-9a-f]{64}'/,
  );
  assert.match(
    executorCiKernelFixture,
    /Get-FileHash -LiteralPath \$absoluteOutputPath -Algorithm SHA256/,
  );
  assert.match(executorCiKernelFixture, /nessie\\\.args=initrd/);
  assert.match(windowsNative, /name: Windows Native/);
  assert.match(windowsNative, /\n    if: always\(\)\n/);
  for (const neededJob of [
    "windows-scope",
    "windows-desktop-tests",
    "windows-executor-tests",
    "windows-desktop-installer",
    "windows-executor-msi",
  ]) {
    assert.match(windowsNative, new RegExp(`- ${neededJob}\\n`));
  }
  assert.match(windowsNative, /test "\$SCOPE" = success/);
  assert.match(windowsNative, /test "\$leg" = "\$expected"/);
  assert.doesNotMatch(ciWorkflow, /WINDOWS_SIGN_|TAURI_SIGNING_/);
  assert.match(
    releaseWorkflow,
    /desktop\/scripts\/windows-installer-smoke\.ps1/,
  );
  assert.match(
    releaseWorkflow,
    /executor\/packaging\/windows\/installer-smoke\.ps1/,
  );
});

test("the release gives Tauri an argument-safe Artifact Signing command", () => {
  const desktopBuild = stepBlock(releaseWorkflow, "Build the desktop bundles");
  assert.match(desktopBuild, /\$signCommand = @\{/);
  assert.match(desktopBuild, /cmd = 'pwsh\.exe'/);
  assert.match(desktopBuild, /'-File', \$signScript/);
  assert.match(desktopBuild, /'-FilePath', '%1'/);
  assert.doesNotMatch(
    desktopBuild,
    /signCommand = \$env:WINDOWS_SIGN_COMMAND/,
  );
});

test("Artifact Signing tool setup is bounded and avoids package-manager installation", async () => {
  const setup = stepBlock(releaseWorkflow, "Install Artifact Signing client tools");
  assert.match(setup, /timeout-minutes: 5/);
  assert.match(setup, /scripts\/prepare-windows-signing\.ps1/);
  assert.doesNotMatch(setup, /winget|msiexec/i);
  assert.match(stepBlock(releaseWorkflow, "Setup Artifact Signing .NET runtime"), /dotnet-version: '8\.0\.x'/);
  const signing = await readFile(resolve(repositoryDirectory, "scripts/sign-windows-artifact.ps1"), "utf8");
  assert.match(signing, /if \(\$env:NESSIE_ARTIFACT_SIGNING_CLIENT_ROOT\)/);
  assert.match(signing, /configured Artifact Signing client directory is unavailable/);
  // Unattended signing must fail rather than open a browser sign-in and wait for a person.
  assert.match(signing, /ExcludeCredentials = @\('InteractiveBrowserCredential'\)/);
});

test("Artifact Signing tool setup refuses an unpinned archive or unsigned library", {
  skip: process.platform !== "win32",
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "nessie-signing-setup-"));
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  try {
    for (const scenario of ["hash", "publisher"]) {
      const envFile = join(directory, `${scenario}.env`);
      await writeFile(envFile, "");
      const fixture = `
        $ErrorActionPreference = 'Stop'
        function Invoke-WebRequest {
          param($Uri, $OutFile, $TimeoutSec, [switch]$UseBasicParsing)
          if ($TimeoutSec -ne 60) { throw 'The download lost its deadline.' }
          [System.IO.File]::WriteAllText($OutFile, 'untrusted fixture')
        }
        ${scenario === "publisher" ? `
          function Get-FileHash { param($LiteralPath, $Algorithm)
            @{ Hash = '7761e5d8f31e54b764da21d33cd8b0a2940e1b05526c7dfcb5e94b0431426f70' }
          }
          function Expand-Archive { param($LiteralPath, $DestinationPath, [switch]$Force)
            $bin = Join-Path $DestinationPath 'bin/x64'
            New-Item -ItemType Directory -Path $bin -Force | Out-Null
            [System.IO.File]::WriteAllText((Join-Path $bin 'Azure.CodeSigning.Dlib.dll'), 'unsigned fixture')
          }
        ` : ""}
        & ${quote(resolve(repositoryDirectory, "scripts/prepare-windows-signing.ps1"))} -DestinationDirectory ${quote(join(directory, scenario))}
      `;
      // Match the release shell; Windows PowerShell cannot use CI's Core module path.
      const result = spawnSync("pwsh", [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", fixture,
      ], { encoding: "utf8", timeout: 20_000, env: { ...process.env, GITHUB_ENV: envFile } });
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, scenario === "hash" ? /pinned SHA-256/ : /valid Microsoft signature/);
      assert.equal(await readFile(envFile, "utf8"), "", "an untrusted tool must never enter the signing environment");
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

// PowerShell's EnhancedKeyUsageList items carry the OID as a string ObjectId
// and have no Value, so both `$_.Value` and `$_.ObjectId.Value` read blanks and
// fail every correctly signed file. The OID collection is the certificate's own
// EKU extension, whose Oid items do have Value.
test("the release reads EKU values from the Oid collection", () => {
  const signatureVerification = stepBlock(releaseWorkflow, "Verify signatures");
  assert.match(signatureVerification, /X509EnhancedKeyUsageExtension/);
  assert.match(
    signatureVerification,
    /ForEach-Object \{ \$_\.EnhancedKeyUsages \} \|\n\s+ForEach-Object \{ \$_\.Value \}/,
  );
  assert.doesNotMatch(signatureVerification, /EnhancedKeyUsageList \|/);
});

test(
  "the executor MSI fixture is deterministic and carries the required marker",
  { skip: process.platform !== "win32" },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "nessie-windows-native-"));
    const outputPath = join(directory, "bzImage");
    try {
      const result = spawnSync(
        "pwsh",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          resolve(
            repositoryDirectory,
            "executor/packaging/windows/create-ci-guest-kernel.ps1",
          ),
          "-OutputPath",
          outputPath,
        ],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr);
      const fixture = await readFile(outputPath, "ascii");
      assert.match(fixture, /nessie\.args=initrd/);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  },
);

// The managed identity trusts exactly two environments, so the expression that
// decides which one a build joins is the whole signing boundary: a release tag
// behind a release owner's approval, main itself without one, nothing else.
test("only a release tag or main itself can reach the signing identity", () => {
  const build = jobBlock(releaseWorkflow, "build");
  const environment = /\n    environment: >-\n((?: {6}.+\n)+)/.exec(`\n${build}`);
  assert.ok(environment, "the build job chooses its environment");
  assert.equal(
    environment[1].replace(/\s+/g, " ").trim(),
    "${{ (startsWith(github.ref, 'refs/tags/v') && inputs.source_ref == github.ref && "
      + "'direct-download-release') || "
      + "(github.ref == 'refs/heads/main' && inputs.source_ref == '' && 'windows-signing') || '' }}",
  );
  assert.match(releaseWorkflow, /\npermissions:\n {2}contents: read\n {2}id-token: write\n/);
  // The source ref reaches PowerShell as data, never spliced into the script.
  const resolveSigning = stepBlock(build, "Resolve signing configuration");
  assert.match(resolveSigning, /NESSIE_SOURCE_REF: \$\{\{ inputs\.source_ref \}\}/);
  assert.doesNotMatch(resolveSigning.split("run: |")[1], /\$\{\{ inputs\./);
  assert.doesNotMatch(releaseWorkflow, /secrets\.(WINDOWS_SIGN|AZURE_)|AZURE_CLIENT_SECRET/);
});

test("main's edge builds and release tags must be signed", () => {
  const edgeBuild = jobBlock(edgeWorkflow, "build");
  assert.match(edgeBuild, /uses: \.\/\.github\/workflows\/desktop-windows\.yml/);
  assert.match(edgeBuild, /require_signed_release: true/);
  assert.match(edgeBuild, /id-token: write/);
  // A cancelling group would restart a forty-minute build on every merge.
  assert.match(edgeWorkflow, /\nconcurrency:\n {2}group: windows-edge\n {2}cancel-in-progress: false\n/);
  assert.match(jobBlock(directDownloadWorkflow, "windows"), /require_signed_release: true/);
});

test("a published Windows build names its commit and versions", () => {
  const build = jobBlock(releaseWorkflow, "build");
  assert.match(stepBlock(build, "Resolve build versions"), /release-components\.mjs version executor/);
  assert.match(stepBlock(build, "Build the desktop bundles"), /version = \$env:NESSIE_DESKTOP_VERSION/);
  assert.match(stepBlock(build, "Collect artifacts"), /artifacts\/build-info\.json/);
  // The checkout is the commit the run was started for, not the branch tip.
  assert.doesNotMatch(releaseWorkflow, /inputs\.source_ref \|\| github\.ref \}\}/);
});

test("shared installer smoke scripts propagate install and uninstall failures", () => {
  for (const smoke of [desktopInstallerSmoke, executorInstallerSmoke]) {
    assert.match(smoke, /\$install\w*\.ExitCode -ne 0/);
    assert.match(smoke, /\$uninstall\w*\.ExitCode -ne 0/);
  }
});
