# Release prep: Readhouse releases and updates from motherhousehq.com

How Readhouse fits the Motherhouse release plan, and what's left. Written 2026-12-10.

Readhouse differs from the other Motherhouse apps in two ways that change the plan:
- **It's open source (MIT) and public.** Anyone may use, change, redistribute or even sell it,
  and that can't be withdrawn for anything already published.
- **It's a self-hosted web app** (SvelteKit on Node), installed with `git clone` and kept running
  by launchd or systemd, not a signed desktop app. Tauri's updater and Apple's notarization don't
  apply.

So the plan for Readhouse is "free, with releases, a support link and an update notice on the
company domain", not "sold with auto-updates".

## The plan for Readhouse

- **It stays free and MIT,** as the README promises ("No account or subscription").
- **Support:** a "Support Readhouse" link in Settings and the README to
  `motherhousehq.com/support` (or a pay-what-you-want Gumroad product). No nags, no locked
  features.
- **Releases:** tagged versions (`v1.1.0`, …) with GitHub Releases notes, plus a page on
  `motherhousehq.com` with the changelog, linking back to the repo.
- **Update notice:**
  - Readhouse may read `https://motherhousehq.com/updates/readhouse.json` (the same shape as the
    other apps' feeds; only the version and notes are needed) and show "Readhouse 1.2 is out",
    with the notes and how to update.
  - It doesn't update itself: the update is `git pull` and a rebuild, and doing that from inside a
    running server is a bigger feature (see below).
  - The check is **off unless the user turns it on.** Readhouse's promise is that it's private,
    and it already runs on people's home machines; a phone-home by default would break that.
- **Paid, optionally, later:** MIT allows selling convenience: a one-click macOS installer
  (Node bundled, launchd set up, a menu-bar item to start, stop and update). That would be a
  separate product built on the open code. It isn't needed now; note it so the code doesn't make
  it harder.

## Already in place

- The licence is MIT. The README credits Motherhouse ("A Motherhouse app, alongside Ditherhouse").
- The launchd label is `com.motherhousehq.readhouse`.
- Version `1.0.0` in `package.json`, and a `v1.0.0` tag.
- Updates already keep the library: the README's update steps are `git pull`, then
  `pnpm install`, `build` and `start`; `DATA_DIR` is kept, and the database upgrades itself.
- A device checklist for releases (`docs/device-checklist.md`) and `mise run check`.

## What's needed

### Fix before pointing anyone at a release
- **The README's install sends people to the old app.** `git clone
  https://github.com/mm0x1/readhouse.git` checks out the default branch, `main`, which is the
  older app. This rewrite lives on `readhouse`, 80 commits ahead. Either:
  - merge `readhouse` into `main` and keep `main` as the release branch (simplest for users); or
  - make `readhouse` the default branch.

  Until then, installs and the update steps (`git pull`) give the wrong app.
- **Install and update from a tag, not a branch,** so users get a tested release rather than
  whatever is on the branch:
  - install: `git clone --branch v1.1.0 …`;
  - update: `git fetch --tags && git checkout v1.2.0`, then the same build steps.

  Put this in the README once tags are regular.
- **Clean up the stale `re-write`, `refactor` and `rework` branches,** so people browsing the
  public repo don't land on them.

### Releases
- **Versioning:** semantic versions in `package.json` and a matching tag. A `CHANGELOG.md` (or
  GitHub Releases notes) saying what changed and whether anything needs doing (for example,
  "AllTalk `alltalkbeta` at commit X or newer").
- **A release checklist** (in `docs/`):
  1. `mise run check`;
  2. the device checklist;
  3. bump the version;
  4. tag and push;
  5. write the GitHub Release;
  6. update `updates/readhouse.json` in `motherhouse-website`.

  A small script can do steps 3–6, like the other apps' release command.
- **Tested AllTalk version:** the README records the AllTalk commit it was tested against. Keep
  that per release; AllTalk has no version endpoint, so the release notes are where users find it.

### In the app
- **Show the running version** in Settings (from `package.json` at build time). Support starts
  with "which version are you on?".
- **The opt-in update check** described above: one request to
  `motherhousehq.com/updates/readhouse.json` when enabled, at most once a day, made by the server
  (not the phone), and shown in Settings. Turned on by a setting or an `.env` variable such as
  `UPDATE_CHECK=1`; the README's configuration table gains a row.
- **"Support Readhouse"** in Settings and the README.
- **Privacy wording:** the README says your books never leave your machine. That stays true;
  if the update check is on, add "and, if you turn on update checks, it asks motherhousehq.com for
  the latest version number once a day".

### Website (in `motherhouse-website`)
- A Readhouse page: what it is, the screenshots in `docs/screenshots`, who it's for, the AllTalk
  requirement, a link to the repo and the install steps, the changelog, and the support link.
- `updates/readhouse.json`, updated by the release script.

### Later, only if wanted
- **Self-update from Settings** (pull the next tag, install, rebuild, restart under launchd or
  systemd). Useful, but it gives the web app a lot of power over the machine; it needs
  passcode-only access and careful failure handling.
- **The paid convenience installer** described above.
- **Docker image** for people who'd rather not install Node: another distribution channel with
  its own updates (`docker pull`), versioned by the same tags.

## Suggested order

1. Merge the rewrite into `main` (or make `readhouse` the default branch), and fix the README's
   install and update steps to use tags.
2. Version display, a CHANGELOG and a release checklist.
3. The website page and the support link.
4. The opt-in update check reading `motherhousehq.com/updates/readhouse.json`.
