param([ValidateSet('Start','Stop','Remove')][string]$Action,
  [string]$Executable,[string]$Directory,[int]$DebugPort=9333,[switch]$Graceful)
$ErrorActionPreference='Stop'
$scope=[Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($Directory))
$taskName='NessieNativeCache-'+[Convert]::ToHexString($scope).Substring(0,12)
$record=Join-Path $Directory 'process.json'
if($Action -eq 'Start') {
  $launch=Join-Path $Directory 'launch.ps1'
  $exe=$Executable.Replace("'","''")
  $profile=(Join-Path $Directory 'profile').Replace("'","''")
  $recordLiteral=$record.Replace("'","''")
  @"
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=$DebugPort --remote-debugging-address=127.0.0.1'
`$env:WEBVIEW2_USER_DATA_FOLDER='$profile'
`$p=Start-Process -FilePath '$exe' -PassThru
@{pid=`$p.Id;birthMs=([DateTimeOffset]`$p.StartTime).ToUnixTimeMilliseconds();executable='$exe'} | ConvertTo-Json -Compress | Set-Content '$recordLiteral'
`$p.WaitForExit()
"@ | Set-Content $launch
  Remove-Item $record -ErrorAction SilentlyContinue
  $owner=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $principal=New-ScheduledTaskPrincipal -UserId $owner -LogonType Interactive -RunLevel Limited
  $command=New-ScheduledTaskAction -Execute (Get-Command pwsh.exe).Source -Argument "-NoProfile -File `"$launch`""
  $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName $taskName -Action $command -Principal $principal -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
} elseif($Action -eq 'Stop') {
  if(Test-Path $record) {
    $saved=Get-Content $record -Raw | ConvertFrom-Json
    $p=Get-Process -Id $saved.pid -ErrorAction SilentlyContinue
    if($p) {
      if($p.Path -ne $Executable -or ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() -ne $saved.birthMs) {
        throw 'Refusing to stop a different process'
      }
      if($Graceful) {
        $null=$p.CloseMainWindow()
        if(-not $p.WaitForExit(5000)){throw 'The owned native window did not close normally'}
      } else {taskkill.exe /PID $saved.pid /T /F | Out-Null}
    }
  }
} else {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
}
