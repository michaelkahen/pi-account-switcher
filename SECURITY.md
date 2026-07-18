# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub Security Advisories instead of opening a public issue.

## Credential handling

The project stores profile credentials under `~/.pi/account-switcher/` with restrictive permissions. It never intentionally prints or logs credentials. Do not commit any `auth.json`, `shared-auth.json`, or account-switcher state directory.

If credentials appear in terminal output, logs, issue reports, or chat transcripts, revoke the affected session and authenticate again.
