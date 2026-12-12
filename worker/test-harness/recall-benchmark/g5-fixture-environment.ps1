$profileUri = [uri]$env:DATABASE_URL
if ($profileUri.Scheme -ne 'postgresql' -or $profileUri.Host -ne '127.0.0.1' -or
    $profileUri.Port -ne 15462 -or $profileUri.AbsolutePath -ne '/weekly_projection_test' -or
    $env:G5_FIXTURE_DATABASE -cnotmatch '^weekly_projection_test_(g5_[a-z0-9_]+|r23_(300|1000|3000|10000|20000)_(raw|resolved)_[a-z0-9]+)$') {
  throw 'Expected the shared loopback PostgreSQL profile and a named disposable memory study database.'
}
$fixtureUri = [UriBuilder]::new($profileUri)
$fixtureUri.Path = $env:G5_FIXTURE_DATABASE
$env:DATABASE_URL = $fixtureUri.Uri.AbsoluteUri
$env:NESSIE_DB_URL = $env:DATABASE_URL
