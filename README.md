# pi-account-switcher

Seamlessly switch between multiple ChatGPT/Codex OAuth accounts in [Pi](https://pi.dev) while preserving the active session.

## Features

- Isolated `openai-codex` OAuth credentials for each named profile
- `/swap` command that restarts Pi and resumes the exact session
- One optional xAI subscription login shared across OpenAI profiles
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

Verify the command:

```bash
pi-account --help
```

## Initial setup

Create two profiles:

```bash
pi-account init primary secondary
```

The first profile receives a byte-for-byte copy of the existing Pi `auth.json`, if present. Its contents are not printed or logged.

Authenticate the second OpenAI account:

```bash
pi-account secondary
```

Inside Pi, run `/login` and select ChatGPT/Codex. Quit when authentication succeeds.

Thereafter, launch either profile:

```bash
pi-account primary
pi-account secondary
```

Running `pi-account` without a profile opens the most recently used profile.

## Switch accounts inside Pi

Pi must be launched with `pi-account` for switching to work:

```text
/account             Show the active profile
/swap                Select another profile
/swap secondary      Switch directly
```

`/swap` gracefully shuts down Pi, relaunches it under the selected account, and resumes the exact session file. The status bar displays `account:<profile>`.

## Share one xAI OAuth login

Launch either profile and authenticate xAI once:

```text
/login xai
```

When Pi exits or `/swap` runs, only the `xai` credential is synchronized through the private shared store. Every `openai-codex` credential remains isolated.

Do not actively use the same shared xAI OAuth login from two Pi processes simultaneously. Refresh-token rotation by the provider may invalidate one process's token.

## Commands

```text
pi-account init [profile-a profile-b ...]  Create profiles
pi-account add <profile>                   Add a profile
pi-account list                            List profiles
pi-account use <profile>                   Set the default profile
pi-account login <profile>                 Launch a profile for login
pi-account update                          Update the shared Pi installation
pi-account [profile] [-- <pi arguments>]   Launch Pi
```

Pass Pi arguments after `--`:

```bash
pi-account primary -- --model gpt-5.4
```

## Updating

Update Pi once for all account profiles:

```bash
pi-account update
```

Update this package from GitHub:

```bash
npm install -g github:michaelkahen/pi-account-switcher
```

## Storage and security

```text
~/.pi/account-switcher/
├── current
├── shared-auth.json        # xAI OAuth only
├── profiles/
│   ├── primary/auth.json
│   └── secondary/auth.json
└── requests/
```

- Directories use mode `0700`.
- Created credential and control files use mode `0600`.
- Shared non-secret configuration links back to `~/.pi/agent`.
- Sessions remain in `~/.pi/agent/sessions` and are available to every profile.
- Credentials are never intentionally written to terminal output.
- Do not commit `~/.pi/account-switcher`, `auth.json`, or `shared-auth.json`.

See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Development

```bash
npm ci
npm run check
npm pack --dry-run
```

## License

[MIT](LICENSE)
