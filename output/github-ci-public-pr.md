## Summary

Computer monitoring no longer invokes GitHub's CLI or collects failing pull requests. Failing CI uses the selected team's GitHub app in Nessie.

Remove the collector and its monitor hook. Retain the optional legacy CI wire field so older installed versions can continue sending signed snapshots; Nessie's server discards it on intake and read.

No screen changes in this repository.

## Testing

Pending final local source gates on Maxis with Node 22.23.4. Branch CI Verify and Native (windows-2022) have passed.

Installed upgrades and a live GitHub OAuth account were not exercised.
