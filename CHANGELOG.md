# Changelog

All notable changes to this project will be documented here.

## Unreleased

- Share every `auth.json` entry except profile-specific `openai-codex` OAuth,
  including OpenRouter API keys.
- Replace the `pi-account` executable with dedicated `pi-primary` and
  `pi-secondary` commands.

## 0.1.0 - 2026-07-18

- Add isolated OpenAI/Codex OAuth profiles.
- Add seamless `/swap` with exact-session resume.
- Add shared xAI OAuth synchronization (superseded by sharing all non-OpenAI credentials).
- Add profile management and Pi update commands.
- Add credential locking, atomic writes, tests, and documentation.
