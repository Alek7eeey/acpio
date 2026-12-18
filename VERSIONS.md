# Release history

One row per release, newest first. A release is a `v<major>.<minor>.<patch>` git
tag — the release run pushes it (`.github/workflows/release.yml`) and npm holds
these same numbers, so this table lists the versions that were actually published
instead of every commit day.

The next release is one patch above the highest tag reachable from the revision;
a tagged revision reports its own tag (`scripts/releaseTags.mjs`). Tags live in
git, so the number needs no network and reads the same on every machine.

Release dates use `DD.MM.YY` (author date of the tagged commit).

| Version | Released |
|---------|----------|
| 0.1.51 | 11.12.26 |
| 0.1.50 | 30.11.26 |
| 0.1.49 | 24.11.26 |
| 0.1.48 | 19.11.26 |
| 0.1.47 | 15.11.26 |
| 0.1.46 | 11.11.26 |
| 0.1.45 | 10.11.26 |
| 0.1.44 | 03.11.26 |
| 0.1.43 | 31.10.26 |
| 0.1.42 | 28.10.26 |
| 0.1.41 | 22.10.26 |
| 0.1.40 | 22.10.26 |
| 0.1.39 | 20.10.26 |
| 0.1.38 | 17.10.26 |
