# Releasing preact-bombadil

## Contributing

Run `pnpm changeset` for a change that affects consumers. Select the affected packages and write a short, user-facing description of the outcome. Commit the Markdown file with the change. Use `pnpm changeset status --since=origin/main` to inspect the proposed versions on a branch.

The four packages use a fixed release group. They share the scenario and replay runtime, so the largest requested bump applies to all four. The workspace root and example apps stay private. The version PR owns the version numbers and changelogs.

## Maintainer setup

- In [Actions settings](https://github.com/JoviDeCroock/preact-bombadil/settings/actions), enable **Allow GitHub Actions to create and approve pull requests** so Changesets can open its version PR. The workflow requests write access only for the jobs that need it.
- Use the GitHub environment `npm`. On npm, configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each of `@preact-bombadil/core`, `@preact-bombadil/signals`, `preact-bombadil` and `@preact-bombadil/cli`. Select GitHub Actions, owner `JoviDeCroock`, repository `preact-bombadil`, workflow `release.yml` and environment `npm`. Allow staging only. The workflow uses OIDC and needs no long-lived npm token.
- For a new name, ensure the maintainer controls the npm scope and has write access. If the package has no settings page yet, bootstrap it with an authenticated maintainer account. From a clean, versioned checkout, run `pnpm pack:local` and use `npm stage publish <archive.tgz> --access public` for each new package. This creates a public placeholder and queues the real package for [manual approval](https://docs.npmjs.com/staged-publishing/). Review and approve the initial versions before relying on subsequent automated stages. Never stage a development build. Local staging alone does not create GitHub releases.

## Release flow

1. A push to `main` with pending changesets opens or updates the **Version Packages** PR. Review the changelogs and version bumps. Run `pnpm run release:dry-run` on the version branch to preview all four packages without uploading anything or creating tags.
2. After merge, the release job checks npm versions and Git tags. It skips `0.0.0`, published versions and tags already created for pending stages. With work to do, the `npm` job builds and verifies the workspace, then stages the packages in dependency order. Public repositories request provenance.
3. Changesets creates a tag and GitHub release for each successful stage. These record staging. Check `npm stage list` and inspect the contents with `npm stage view <stage-id>` or `npm stage download <stage-id>` before approving on npm. Approve core first, then the adapters and CLI. Use `npm stage approve <stage-id>` with 2FA or use npm's web interface.
4. If staging fails partway, inspect the existing stages and tags before rerunning the workflow. Successful tags prevent duplicate submissions. If a staged version is rejected, prepare a new changeset for the correction. `pnpm run release` performs real staging and creates local tags, so use the dry run for routine checks.
