# Nessie CLI fault reporting

Fault reporting is off by default. Set `NESSIE_CLI_SENTRY_DSN` to opt in to
reports for unexpected command failures and fatal process errors. Reports contain a fixed fault
category and sanitized stack frames. Usage errors, missing local prerequisites
and ordinary subprocess failures stay in the terminal.

`nessie local doctor` and Postgres readiness errors show the database host and
port. Local HTTP readiness probes stop at their retry deadline.
