# nhlHistory

A static explorer of the NHL player graph. `web` is the React and Vite site,
deployed by Vercel from `main`. `scraper` builds the JSON in `web/public/data`.

## Commands

Run from the repository root, on Node 24.

- `npm run check`: everything below, in order. Run it before a pull request.
- `npm run typecheck`, `npm run lint`, `npm run ratchet`, `npm run test`,
  `npm run build`

## Checks

| Rule | What enforces it |
|---|---|
| Types hold, strict mode | `tsc` in `web` and `scraper` |
| No `any`, no `@ts-ignore`, no empty block, no unused code, `===` only | ESLint (`eslint.config.mjs`) |
| Hooks are called correctly | ESLint `react-hooks/rules-of-hooks` |
| No forgotten `await`, no promise where a value is expected, every `switch` case handled | ESLint, type-aware rules |
| No known security flaw in the code | CodeQL (`.github/workflows/codeql.yml`), on every pull request and weekly |
| No known vulnerable dependency | Dependabot alerts and security updates, on GitHub |
| No new comments | `scripts/ratchet.mjs` |
| No new `console.log`, non-null `!` or `eslint-disable` | `scripts/ratchet.mjs` |
| Path finding is correct | `web/src/lib/bfs.test.ts` |
| The data parses, links up, and no player or edge count drops below `main` | `web/contract/data.test.ts` |
| The site builds | `vite build` |

The ratchet compares the changed files with where the branch left `main`.
Existing cases stay, including ones moved from one changed file to another; a
file's count may only go down. On save, a hook runs the ratchet and ESLint on
the one file, and a case still present in another file counts as existing until
the branch check. CI runs `npm run check` on every pull request.

## Working here

- A push to `main` redeploys the live site. Work on a branch and open a pull
  request.
- `web/public/data` is the only copy of the data. Do not delete or regenerate
  it without being asked.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for TWright-28/nhlHistory, via `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
