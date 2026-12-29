# Release Management

This guide is mandatory for maintainers and AI agents. Scio uses Semantic
Versioning, a maintained changelog, and releases on merge: when a merge to
`main` brings a new version in `backend/app/VERSION`, CI publishes it. A merge
without a new version publishes nothing. No additional services,
tokens, or release dependencies are required: GitHub Actions uses `GITHUB_TOKEN`.

All content published to GitHub must be in English, including commit messages,
PRs, issues, review comments, release notes, and repository documentation.
Changelog entries and section headings must also be in English. Translations of
historical changelog entries preserve their meaning, versions, and dates; they
do not change existing tags or published release artifacts.

## Versions and changes

- Git tags: `vMAJOR.MINOR.PATCH`, stable releases only; no prereleases.
  Changelog headings use the same form (`## [vX.Y.Z] - YYYY-MM-DD`).
- Image tags: `X.Y.Z` and `X.Y`, without `v` and without `latest`. Images up to
  0.15.0 were published as `vX.Y.Z` and `latest`; those tags stay untouched.
- `PATCH`: compatible bug fixes; `MINOR`: new features;
  `MAJOR`: incompatible changes starting at 1.0. Before 1.0, incompatible
  changes require a new minor version and an explicit upgrade note.
- The authoritative app version is `backend/app/VERSION`; FastAPI reads it
  directly (visible at `/api/health`). `frontend/package.json` and both root version
  fields in `frontend/package-lock.json` must match. The release script updates
  these files together; do not maintain their versions separately by hand.
- This process starts from **0.6.0**, already documented in the changelog.
  Do not retroactively change historical release artifacts or tags.
- For each relevant change, add a clear English entry under `## [Unreleased]`
  in `CHANGELOG.md`: `Added`, `Changed`, `Fixed`, and `Upgrade notes` as needed.
  Empty sections are unnecessary. Explicitly mention migrations, new volumes
  or variables, and incompatible changes.
- Not every commit needs a release. Choose the version bump based on all
  changes since the previous release, rather than the number of commits.

## Prepare a release

Merging a new version publishes it, so change the version only when publication
has been requested; `cpm` or `yolo` on a user-visible change counts as such a
request. Setting up this process or making a regular feature change alone does
not authorize a release.

1. Fetch current tags and `main` (`git fetch origin --tags`), then review the
   changelog and changes since the previous tag. Prepare the version on the
   branch of the change, in the same PR; use a dedicated branch only to release
   changes that are already merged. Do not commit unrelated working files or
   user data.
2. Review `Unreleased` in full and choose the new version. From the repository root:

   ```bash
   python3 scripts/release.py prepare 0.6.1
   python3 scripts/release.py check
   ```

   Replace the example version. The script bumps all version fields, dates
   the existing `Unreleased` content, and leaves an empty `Unreleased` section
   for future changes. It creates neither a commit nor a tag.
3. All checks must pass:

   ```bash
   python3 -m unittest discover -s scripts -p 'test_*.py'
   (cd backend && uv run ruff check && uv run ruff format --check && uv run pytest)
   (cd frontend && npm run typecheck && npm run lint && npm test && npm run build)
   (cd frontend && npm run test:e2e && npm run test:visual)
   ./scripts/docker-smoke.sh
   ```

   The smoke test builds the image and starts it without API keys: once as it is,
   checking health, the app version and the web page, and once hardened like the
   Compose template, checking that it saves and keeps its data. The browser
   tests and the image comparison are described in [AGENTS.md](AGENTS.md).
4. Open the app with the prepared version and verify the affected workflows.
   Do not run paid AI generation without a corresponding request. Add a
   concrete, nontechnical click-test instruction to the changelog if needed
   for the release. Commit the version as `chore: release vX.Y.Z` and open or
   update the PR.

Regular CI checks version consistency, release script tests, and the Docker
smoke test in addition to app tests, including the browser tests. It does not
run the image comparison. CI does not replace the manual click test.

## Publish a release

1. Merge the PR into `main` after CI passes. Do not create or push a tag by hand.
2. Monitor the **Tests** workflow run on `main`. After all test jobs, the
   browser tests and the Docker smoke test pass, its **Release** job compares `backend/app/VERSION`
   with the existing tags. If `vX.Y.Z` exists, it publishes nothing. If the tag
   query fails, the job stops. For a new version it:

   1. reads the dated changelog section as release notes and stops if it is
      missing or empty;
   2. builds and pushes `ghcr.io/sg303/scio:X.Y.Z` and `ghcr.io/sg303/scio:X.Y`;
   3. creates the tag `vX.Y.Z` on the merged commit and the GitHub Release.

3. Verify the version under GitHub → Releases and the GHCR tag. A release is
   considered published only after the entire workflow succeeds.

If a run fails, rerun the failed jobs: the tag is created last, so a rerun
publishes the same commit again until the release exists. If code needs changing
after the tag exists, prepare a new version. Never move, delete, or reuse an
existing tag for another commit. Runs on `main` are serialized and a running one
is never cancelled; a waiting run can be replaced by a newer push, which then
publishes the version.

## Update and rollback on the owner's installation

The existing Compose template builds locally from the checkout. Publishing
a GitHub Release does not update that installation automatically. To install
a specific release:

1. Stop the container (`docker compose down`). Back up all of `data/` and
   `uploads/` to a separate location; if used, also back up the confidential
   `claude/` directory. Automatic database backups do not include uploaded images.
2. Check out the release tag (`git fetch origin --tags`,
   `git switch --detach vX.Y.Z`), then run `docker compose up -d --build`.
   Keep local Compose and environment files. Migrations run automatically
   on startup, after a copy of the database (`data/backups/scio-before-*.db`,
   see README.md, "Backups").
3. Open the app: visit the Dashboard, an existing subject, and a deck; verify
   existing notes and images. `/api/health` shows the installed app version.

Alternatively, replace `build: .` in the local Compose file with
`image: ghcr.io/sg303/scio:X.Y.Z` (`vX.Y.Z` up to 0.15.0), then run
`docker compose pull && docker compose up -d --no-build`. Keep volumes and
settings. Record the image digest from GHCR for reproducible deployments;
`X.Y` is a moving pointer and is unsuitable as a rollback target; `latest` is
no longer updated.

If problems occur, stop the container, restore the previous code tag or image
digest together with matching backups of `data/` and `uploads/`, and restart.
An older image alone does not undo database migrations. Restoring a backup loses
changes made since that backup, so coordinate data restoration with the owner.
Do not improvise down migrations or delete or rename data tables as a repair.
