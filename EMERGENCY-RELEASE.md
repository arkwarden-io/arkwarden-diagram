# Emergency release

How a security fix ships from this repository without waiting for the normal release cadence. Response targets and
how to report a vulnerability are in [SECURITY.md](SECURITY.md).

1. **Keep it private.** Open a draft security advisory for the report in this repository (**Security → Advisories →
   New draft security advisory**), and request a CVE from it if one applies. Prepare the fix in the advisory's
   temporary private fork. Actions don't run there, so run the tests locally.
2. **Fix PR.** When the fix is ready, open it against `main` as a `fix:` commit (never `fix!:`, which the
   title check refuses; if it changes behaviour users rely on, say in the pull request what they must change). Every required check runs, as on any pull request; none is skipped. Merge it as soon as
   they pass, to keep the window between the public fix and the release short.
3. **Dependency cooldowns don't hold a fix back.** The cooldowns in `.github/dependabot.yml` delay only
   Dependabot's version updates. Dependabot security updates ignore them, and the fix PR can bump any
   dependency by hand.
4. **An upstream fix less than 24 hours old.** If `.npmrc` sets a minimum release age, an install refuses a
   version younger than that. Take the upstream fix as an exact version, record the exception and its expiry in
   the fix PR, and remove the exception once the version has aged past the gate.
5. **Release.** Merging the `fix:` commit makes release-please refresh the release PR (`chore(main): release cli
   X.Y.Z`) with the fixed version and its CHANGELOG entry; don't bump either by hand. Merge that PR as soon as its
   checks pass. release-please then tags `vX.Y.Z` and publishes the release, and `release-cli.yml` checks that
   the tag matches the version and points at `main`, builds and tests the CLI, attests the bundle's build provenance,
   and attaches it with `SHA256SUMS`.
6. **Check what shipped.** `gh attestation verify arkwarden-diagram-X.Y.Z.mjs --repo arkwarden-io/arkwarden-diagram`
   passes, and the bundle's hash matches `SHA256SUMS`.
7. **Publish the advisory.** Publish the draft advisory, naming the fixed version and the new bundle's SHA-256. Published advisories reach
   the GitHub Advisory Database, which drives Dependabot alerts for everyone who depends on this repository.
8. **Tell users who pin.** Workflows that download the CLI at a pinned version and hash keep the old bundle: the advisory gives the new version and its SHA-256 to pin.
