# pi-account-switcher

Seamlessly switch between multiple ChatGPT/Codex OAuth accounts in
[Pi](https://pi.dev) while preserving the active session.

## Features

- Isolated `openai-codex` OAuth credentials for primary and secondary profiles
- `/swap` command that restarts Pi and resumes the exact session
- All non-OpenAI credentials (including OpenRouter API keys) shared across profiles
- Shared Pi settings, extensions, models, and sessions
- Atomic mode-`0600` credential writes and cross-process synchronization locks
- One Pi installation and update path for every account

> Use this for legitimate manual account switching, not automated quota evasion.

## Requirements

- Node.js 22.19 or newer
- [Pi coding agent](https://pi.dev) installed and available as `pi`
- ChatGPT Plus/Pro accounts supported by Pi's Codex login

## Install

Install directly from GitHub:

```bash
npm install -g github:michaelkahen/pi-account-switcher
```

Or clone and install:

```bash
git clone https://github.com/michaelkahen/pi-account-switcher.git
cd pi-account-switcher
npm install
npm run check
npm install -g .
```

Verify the commands:

```bash
pi-primary --help
pi-secondary --help
```

## Initial setup

Create the primary and secondary profiles:

```bash
pi-primary init
```

The primary profile receives a byte-for-byte copy of the existing Pi
`auth.json`, if present. Its contents are not printed or logged.

Authenticate the secondary OpenAI account:

```bash
pi-secondary login
```

Inside Pi, run `/login` and select ChatGPT/Codex. Quit when authentication
succeeds.

Thereafter, launch either profile directly:

```bash
pi-primary
pi-secondary
```

## Switch accounts inside Pi

Pi must be launched with `pi-primary` or `pi-secondary` for switching to
work:

```text
/account             Show the active profile
/swap                Select another profile
/swap secondary      Switch directly
```

`/swap` gracefully shuts down Pi, relaunches it under the selected account, and
resumes the exact session file. The status bar displays `account:<profile>`.

## Share non-OpenAI credentials

Every authentication entry other than `openai-codex` is synchronized between
profiles. That includes OpenRouter API keys and optional provider OAuth logins,
so a credential added while using `pi-secondary` is available the next time you
launch `pi-primary` (and vice versa). `openai-codex` is the only profile-specific
entry.

For example, configure OpenRouter once in either profile using Pi's normal
configuration flow. The launcher synchronizes it before starting the other
profile and after Pi exits or `/swap` runs.

Do not actively use the same shared OAuth login from two Pi processes
simultaneously. Refresh-token rotation by a provider may invalidate one process's
token.

## Commands

```text
pi-primary init                   Create primary and secondary profiles
pi-primary | pi-secondary         Launch Pi with that OAuth profile
pi-primary login                  Launch primary for authentication
pi-secondary login                Launch secondary for authentication
pi-primary list                   List profiles (either command works)
pi-primary update                 Update the shared Pi installation
```

Pass Pi arguments after `--`:

```bash
pi-primary -- --model gpt-5.4
pi-secondary -- --model gpt-5.4
```

## Updating

Update Pi once for all account profiles:

```bash
pi-primary update
```

Update this package from GitHub:

```bash
npm install -g github:michaelkahen/pi-account-switcher
```

## Storage and security

```text
~/.pi/account-switcher/
├── current
├── shared-auth.json        # All auth entries except openai-codex
├── profiles/
│   ├── primary/auth.json
│   └── secondary/auth.json
└── requests/
```

- Directories use mode `0700`.
- Created credential and control files use mode `0600`.
- Shared non-secret configuration links back to `~/.pi/agent`.
- Sessions remain in `~/.pi/agent/sessions` and are available to every profile.
- `openai-codex` credentials remain separate; every other auth entry is shared.
- Credentials are never intentionally written to terminal output.
- Do not commit `~/.pi/account-switcher`, `auth.json`, or `shared-auth.json`.

See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Development

```bash
npm ci
npm run check
npm pack --dry-run
```

Keep changes focused, avoid logging credential contents, and describe any
security implications in pull requests.

## License

[MIT](LICENSE)
