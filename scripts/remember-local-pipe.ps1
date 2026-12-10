#requires -Version 7.6
# Keep this process in the foreground for the lifetime of a Windows development pairing.
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:NODE_ENV -cne 'development') { throw 'Windows development mode is required.' }
$suffix = $env:NESSIE_REMEMBER_LOCAL_PIPE
if (!$suffix -or $suffix -cnotmatch '\A[A-Za-z0-9-]{1,64}\z') { throw 'Invalid NESSIE_REMEMBER_LOCAL_PIPE.' }
$origin = $env:NESSIE_REMEMBER_URL -as [uri]
if (!$origin -or !$origin.IsAbsoluteUri -or $origin.Scheme -ne 'https' -or $origin.UserInfo -or
    $origin.AbsolutePath -ne '/' -or $origin.Query -or $origin.Fragment -or $origin.Port -lt 1) {
    throw 'NESSIE_REMEMBER_URL must be an HTTPS origin.'
}

# Only the configured port is used. The next hop is always IPv4 loopback.
Add-Type -Path (Join-Path $PSScriptRoot 'RememberPipeRelay.cs')
$name = "nessie-remember-$suffix"
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
$network = [Security.Principal.SecurityIdentifier]::new([Security.Principal.WellKnownSidType]::NetworkSid, $null)
$acl = [IO.Pipes.PipeSecurity]::new()
$acl.SetOwner($owner)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($network, 'FullControl', 'Deny'))
$acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($owner, 'FullControl', 'Allow'))
$listeners = [Collections.Generic.List[IO.Pipes.NamedPipeServerStream]]::new()
$stop = [Threading.CancellationTokenSource]::new()
try {
    for ($i = 0; $i -lt 4; $i++) {
        $options = [IO.Pipes.PipeOptions]::Asynchronous
        if ($i -eq 0) { $options = $options -bor [IO.Pipes.PipeOptions]::FirstPipeInstance }
        $listeners.Add([IO.Pipes.NamedPipeServerStreamAcl]::Create($name, 'InOut', 4, 'Byte', $options,
            16384, 16384, $acl, 'None', 0))
    }
    $tasks = [Threading.Tasks.Task[]]@($listeners | ForEach-Object {
        [Nessie.RememberPipeRelay]::ServeAsync($_, $origin.Port, $stop.Token)
    })
    Write-Output "Remember pipe ready: $name"
    $first = [Threading.Tasks.Task]::WhenAny($tasks)
    while (!$first.Wait(250)) {}
    $first.Result.GetAwaiter().GetResult()
} finally {
    $stop.Cancel()
    foreach ($pipe in $listeners) { $pipe.Dispose() }
    $stop.Dispose()
}
