
# AGENTS.md

## Project Overview

This repository is a customized fork of
ethanwillis/zotero-scihub.

Upstream:
https://github.com/ethanwillis/zotero-scihub

The goal is to improve batch PDF retrieval reliability,
task management, progress reporting, and usability,
while minimizing divergence from upstream.

## Development Principles

- Prefer the simplest reliable implementation.
- Reuse existing code and native Zotero APIs.
- Avoid unnecessary dependencies and abstractions.
- Preserve upstream functionality and compatibility.
- Do not redesign unrelated components.
- Do not bypass CAPTCHA or server access restrictions.
- Distinguish confirmed facts from assumptions.
- Inspect actual source code before making changes.

## Branch Strategy

- master: tracks the upstream repository.
- custom: maintains customized functionality.
- Feature branches: used for individual development tasks.

Do not commit custom features directly to master.
Do not automatically merge pull requests.

## Development Environment

- Node.js 22.x
- npm
- TypeScript

Install dependencies:

    npm ci

Run tests:

    npm test

Build the plugin:

    npm run build

Reuse existing build and release infrastructure.

## Zotero Compatibility

- Preserve supported Zotero versions.
- Prefer native Zotero UI components.
- Verify API compatibility before introducing new APIs.
- Preserve existing user preferences where possible.
- Avoid changes to unrelated Zotero library data.

## Download Task Management

- Use a global sequential download queue.
- Prevent duplicate or concurrent conflicting tasks.
- Respect server rate limits.
- Pause on CAPTCHA and require manual verification.
- Resume only after explicit user action.
- Skip ordinary per-item failures when appropriate.
- Preserve successfully downloaded attachments.
- Ensure accurate progress and result statistics.
- Clean up resources when tasks are cancelled
  or the plugin is disabled.

## Testing Requirements

For every functional change:

1. Add or update relevant unit tests.
2. Run npm test.
3. Run npm run build.
4. Report actual results.
5. Distinguish automated tests from manual Zotero tests.

Never claim that unexecuted tests have passed.

## Release Management

- Reuse existing GitHub Actions workflows.
- Generate installable XPI artifacts.
- Maintain CHANGELOG.md.
- Prevent upstream updates from unintentionally
  overwriting customized releases.
- Verify plugin version and update metadata.

Do not publish formal releases without user approval.

## Maintenance

When updating from upstream:

- Inspect upstream changes first.
- Preserve necessary custom functionality.
- Remove custom code that is now implemented upstream.
- Minimize merge conflicts and long-term maintenance cost.

## Task Completion Report

For each task, report:

- Changes implemented.
- Files modified.
- Tests executed and results.
- Build status and artifact location.
- Known limitations.
- Manual verification requirements.
- Remaining compatibility risks.
