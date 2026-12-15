# Nessie CLI fault reporting

Fault reporting is off by default. Set `NESSIE_CLI_SENTRY_DSN` to opt in to
reports for unexpected command failures. Reports contain a fixed fault
category and sanitized stack frames. Usage errors, missing local prerequisites
and ordinary subprocess failures stay in the terminal.
