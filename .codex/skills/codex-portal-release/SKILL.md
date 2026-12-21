---
name: codex-portal-release
description: Project-specific development, versioning, and release workflow for /Users/zhujiangyong/Software/codex-portal. Use whenever Codex changes this React/Tauri repository, implements account or configuration features, updates the application version, prepares a release, or is explicitly asked to publish a Codex Portal version.
---

# Codex Portal Development and Release

## Scope

Apply this workflow only inside `/Users/zhujiangyong/Software/codex-portal`.

Treat saved `auth.json` content, tokens, account email addresses, and the local SQLite database as secrets. Never print real credential content, read the user's live `~/.codex/auth.json` merely to inspect its shape, or place credentials in source, fixtures, logs, screenshots, or tool output.

## Start Work

1. Inspect the current branch and worktree with `git status --short` before editing.
2. Preserve all existing user changes and avoid unrelated rewrites.
3. Resolve implementation details from the repository when the requested behavior is sufficiently determined. Ask one concise question only when different interpretations would materially change behavior.
4. Keep React UI changes consistent with the existing compact monochrome desktop design. Organize Rust commands and data access by business module; keep `src-tauri/src/lib.rs` focused on application startup, shared-state initialization, and command registration.

Outside an explicitly authorized release, do not create or switch branches, commit, push, tag, or open a pull request unless the user asks for that Git operation. During a release, perform the necessary Git operations under the release workflow below.

### Commit Scope

Unless the user explicitly requests a limited commit, every authorized commit includes all current workspace changes: tracked modifications and deletions, plus non-ignored untracked files. Inspect the full diff, then use `git add -A` from the repository root. Do not limit the commit to the current task, files edited by Codex, or changes made during the current session. Preserve existing file contents when including other work; inclusion does not authorize unrelated rewrites. This full-workspace default was adopted from the user's explicit correction on 2026-09-10.

### Branch Naming

When branch creation is authorized, name the branch after the current date in the session's timezone: `YYYY-MM-DD` (for example, `2026-09-08`). If that name already exists locally or in known remote refs, use the first available suffix starting at `-2`, then `-3`, and so on: `2026-09-08-2`, `2026-09-08-3`.

Use the date alone, without prefixes such as `feat/`, `feature/`, or `codex/`, and without feature or task names. Keep all existing uncommitted changes on the new branch; creating a branch does not authorize committing or pushing them. Continue using the current branch unless another branch operation is requested.

## Implement Changes

- Keep frontend pages and components in `src/`, shared hooks in `src/hooks/`, utilities in `src/utils/`, and account types in `src/types/`.
- Under `src-tauri/src/`, keep account management in `accounts/`, authentication in `auth/`, session parsing/sync/statistics in `sessions/`, and Codex configuration/version detection in `codex/`. Keep shared runtime state in `state.rs`, database initialization in `db.rs`, common HTTP and timestamp helpers in `http.rs` and `time.rs`, and skill/update management in `skills.rs` and `updates.rs`.
- Keep module dependencies explicit and expose only the types and functions needed by callers. When tests are explicitly requested, keep unit tests with their owning module. During structural refactors, preserve Tauri command names and serialized fields, database migrations, transaction/lock boundaries, scheduler behavior, and credential handling.
- Preserve raw account and authentication data. Apply masking or formatting only at the presentation boundary unless the user explicitly requests a data migration.
- Prefer browser-native APIs and existing dependencies. Do not install packages merely for small parsing, formatting, or state-persistence tasks.
- Persist application-only UI preferences separately from Codex's `config.toml`; do not mix portal preferences into the user's Codex configuration.
- Do not start services, build, package, install dependencies, deploy, modify unrelated configuration, or update documentation without explicit user authorization. Requested project skill and rule updates authorize editing those files.
  An authorized release also covers the required README updates described below. The only other exception is the local self-use install described in the next subsection.

### Local Self-Use Install

`npm run install:local` is an explicit exception to the local-build prohibition. Run it only when the user explicitly asks to install the current working tree for local daily use; a general request to implement, fix, or verify does not authorize it.

- Build only the local macOS `.app` with updater artifacts disabled: `tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'` (invoked via `npm run tauri -- ...` or `npx tauri ...`). It must not generate updater bundles or signatures, need the release signing key, upload artifacts, push, tag, or create a GitHub Release.
- Replace `/Applications/Codex Portal.app` with the new build and reopen it. Do not touch the installed app if the build fails.
- Treat it as a local convenience install, not a release: do not bump the version, update `README.md`, commit, or dispatch the release workflow as part of the install command.
- During a development batch, keep the application version equal to the latest published release. Run `install:local` for each acceptance build; the matching version keeps the updater quiet.
- Do not bump the version per feature or per local build. Bump exactly once when preparing the release, after the batch passes local acceptance.
- To verify the updater, keep the last local build at the old version and do not run `install:local` after the release version bump. After the release is published, use the About page's check for updates to install the new version. If the bumped version is installed locally before release, the versions match and no update is offered.
- The local app shares its database, settings, and login item with the installed release. Back up data or use a test account before destructive migrations.
- Do not launch the `.app` from `src-tauri/target/release/bundle/macos` directly; a release build rewrites the login item to that path. Install it through `install:local`.
- Do not extend this exception to other local builds, packaging, or verification. The "No Tests or Browser Calls by Default" rules still apply to everything else.
- If the command fails, report the failure and stop; do not work around it by disabling signing, skipping checks, or editing the installed app manually.

## No Tests or Browser Calls by Default

For this project, complete the requested edits without creating or running tests, executing validation commands, or invoking browser/computer-use tools. This also applies when creating or updating this project skill. A general request to implement, fix, or finish work does not authorize these actions.

- Do not run unit, integration, end-to-end, or ad hoc assertion tests; type checks; lint or formatting checks; `git diff --check`; skill validators such as `quick_validate.py`; or builds and previews for verification.
- The `npm run install:local` exception under Implement Changes is a user-requested installation, not a verification build. It does not authorize running that command on your own initiative.
- Do not open a browser, call browser automation tools, take screenshots, perform visual or interaction testing, or start a service or create a preview page for those purposes.
- Use only the source reads and ordinary Git status/diff inspection needed to understand and edit the requested files. Do not add a testing or validation phase, delegate one, or ask for permission to run one as a routine completion step.
- Run a particular check only if the user later explicitly requests it, and stay within that request. An explicitly authorized release may use the release workflow below; it does not authorize extra local tests or browser calls.
- Briefly report the edits and state that tests were not run per the project rule. Do not describe omitted tests as a blocker or claim that unrun checks passed.

## Update the Application Version

Keep the application version synchronized in all five sources:

- `package.json`
- `package-lock.json` at both the root version and `packages[""]` version
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml`
- the `codex-portal` package entry in `src-tauri/Cargo.lock`

Also synchronize any app-version fallback literal in `src/components/About.tsx` with the release version.

When the user requests the next version without naming it, increment the patch component by exactly one. When the user gives an explicit version, use it unchanged. Do not update dependency versions as part of an application version bump.

During local acceptance, keep the version equal to the latest published release. Do not bump it for individual features or local builds. Bump exactly once when the batch is ready for release, so the previous local build can verify the updater after publication.

A version bump is development work only. It never authorizes a release.

## Release Gate

Publish only when the user explicitly asks to **发布版本** or gives another unmistakable instruction to publish the current application version. Do not infer release authorization from a version number, completed implementation, approval of the code, or a request to prepare release files.

An explicit release request, including **发布吧**, authorizes committing all workspace changes under Commit Scope, getting them onto `main`, pushing `main`, and running the publishing workflow. Proceed without a separate Git commit, push, or publication confirmation. Honor any narrower current instruction, such as committing selected files, preparing files only, or not pushing. This authorization convention was adopted from the user's explicit correction on 2026-09-09; commit scope follows the 2026-09-10 correction above.

Without explicit release authorization, do not:

- dispatch `.github/workflows/release.yml`
- create or push a tag
- create, edit, or publish a GitHub Release
- push commits or branches
- build local release artifacts, except for the local self-use install described under Implement Changes

### Release Shorthand

The user may simply say **发布** or **发布了**. Treat this as authorization to select the next version, synchronize all version sources, commit all workspace changes, merge into `main`, push, and dispatch GitHub Actions. Stop after push and dispatch succeed; do not monitor the build. Do not ask for these permissions again. This standing instruction was adopted on 2026-09-20.

When no version is specified, default to the latest published stable version plus exactly one patch increment. If the current work has already prepared an explicit unreleased version, publish that version without incrementing it again. Retrying a failed release also keeps the prepared version. Always check existing releases before selecting the target and respect any explicit version or narrower scope in the current request.

## Preview (Beta) Releases

When the user asks for a **预览版本** / preview / beta, use version `X.Y.Z-beta.N` (next patch of the latest stable, N starting at 1) and dispatch with `-f prerelease=true`. The workflow then creates a GitHub prerelease that is never marked latest. Clients read `releases/latest/download/latest.json`, so stable users are not offered a preview; preview users are offered the next stable release because `X.Y.Z > X.Y.Z-beta.N`. Every run (preview or stable) also uploads `latest.json` to the rolling `preview` prerelease (never delete it); apps whose version has a `-` suffix read that channel (`updates::apply_update_channel`), so preview users get newer previews and then the final stable. Develop with previews, publish stable only when the user says so. Adopted 2026-12-21.

## Update README Before Every Release

Before every authorized release, read and update the repository-root `README.md` to reflect the target version's actual features and user workflows, including any affected installation or usage instructions. Base the update on the source and full release diff, and preserve the existing documentation structure.

Complete this update before committing the release, and include `README.md` in the same release commit so the published documentation matches the shipped code. Release authorization covers these README changes without a separate confirmation. This requirement was explicitly adopted on 2026-10-09.

## Publish an Authorized Release

After explicit release authorization:

1. Select the target version using Release Shorthand and any explicit user instruction, apply Update the Application Version, then verify that the five version sources match and that the target version is not already released.
2. Apply Update README Before Every Release before preparing the release commit.
3. Commit all workspace changes under Commit Scope, including the updated README, existing work, and project-skill updates, integrate them into `main` if needed, and push `main`. Use the release request's Git authorization without asking again; only pause for a remaining blocker or an action outside that scope.
4. Prepare concise release notes from the actual diff and obtain the user's wording when their choice would materially affect the public notes.
5. Dispatch the manual workflow on `main`:
   ```bash
   gh workflow run release.yml --ref main -f release_notes='<release notes>'
   ```
6. Stop after the push and workflow dispatch succeed. Do not query or poll Actions status, watch logs, or wait for publication unless the user explicitly asks. The user receives build-failure emails and wants to avoid consuming quota on repeated checks. If a local watcher is already running when this instruction applies, stop only that watcher, leaving the remote workflow running. This preference was adopted on 2026-09-20.
7. Perform all building, packaging, signing, and release uploads in GitHub Actions. Do not build local release artifacts for publishing. Let the workflow build both macOS architectures and the Windows portable executable, keep intermediate files in Actions artifacts, and create `v<version>` with a published GitHub Release only after all builds succeed. Mark the release as latest after every asset has uploaded. Do not create GitHub Release drafts or a competing manual tag or release. This project preference was explicitly adopted on 2026-09-09.
8. Report the version, commit, successful push to `main`, and successful workflow dispatch. Link the workflow page or a run URL already available without further status queries. Do not claim the build or publication succeeded when its result has not been checked. Later rule-only updates do not require dispatching the same release again.
