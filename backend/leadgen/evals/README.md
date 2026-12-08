# Evals

Offline-replay evaluation of the leadgen pipeline. Recorded pages are served
from the dataset (no live network); the LLM runs live.

```
pnpm eval --runs 5 --model gemini-3.5-flash-lite
# or, without pnpm installed:
npm run eval -- --runs 5 --model gemini-3.5-flash-lite
```

`LLM_API_KEY` must be set. Every run prints a table with the mean and range of
each metric, plus a comparison against the previous saved run:

```
Comparison vs previous run (2026-12-07T10:00:00.000Z, model gemini-3.5-flash-lite, 5 runs)

metric                         |      mean |                range |  previous |     delta
-------------------------------------------------------------------------------------------
company name                   |     96.7% |    93.3% – 100.0% |     93.3% |     +3.4%
domain                         |    100.0% |   100.0% – 100.0% |    100.0% |         0
founder correct                |     86.7% |    80.0% – 93.3% |     83.3% |     +3.4%
INVENTED founder               |      0.0% |      0.0% – 0.0% |      3.3% |     -3.3%
LinkedIn URL                   |     90.0% |    86.7% – 93.3% |     90.0% |         0
wrongly skipped (not_software) |       0.0 |          0.0 – 0.0 |       0.0 |         0
large companies caught         |    100.0% |   100.0% – 100.0% |    100.0% |         0
ready (everything right)       |     63.3% |    60.0% – 66.7% |     60.0% |     +3.3%
```

## Compare versions on the mean of >= 5 runs

LLM sampling makes a single run noisy: one run can be several points off the
next. Two versions are therefore only compared on the **mean of at least 5
runs** (the range is shown to make the spread visible). A one-run improvement
is not an improvement.

## Metrics and targets

| Metric | Meaning | Target |
| --- | --- | --- |
| company name | extracted company matches the label | as high as possible |
| domain | resolved domain matches the label (or both empty) | as high as possible |
| founder correct | every founder the site names was found | as high as possible |
| INVENTED founder | a founder was returned who is not in the label | **0%** |
| LinkedIn URL | normalized company LinkedIn URL matches | as high as possible |
| wrongly skipped (not_software) | software company skipped as not_software | **0** |
| large companies caught | labeled-large companies actually skipped as too_large | as high as possible |
| ready | every check above right for the same case | as high as possible |

## Privacy: the real dataset is never committed

The hand-labeled set contains **real founder names**, so it is kept out of git:

- `evals/dataset/` is gitignored. Put the real 30-case set there as
  `funding-30.json` and the CLI picks it up automatically.
- The repo only ships a tiny **synthetic** fixture set
  (`evals/fixtures/synthetic/dataset.json`, fake people and companies).

## Dataset format

```json
{
  "version": 1,
  "cases": [
    {
      "id": "acme-software",
      "articleUrl": "https://news.example.test/acme-raises",
      "companyName": "Acme AI",
      "domain": "acme.com",
      "founders": ["Jane Doe"],
      "linkedinUrl": "https://www.linkedin.com/company/acme-ai",
      "isSoftware": true,
      "isTooLarge": false,
      "pages": {
        "https://news.example.test/acme-raises": "<html>...recorded article...</html>",
        "https://acme.com/": "<html>...recorded homepage...</html>",
        "https://acme.com/team": "<html>...recorded team page...</html>"
      }
    }
  ]
}
```

- `pages` maps exact fetched URLs to recorded HTML. The article URL must be
  present. Anything not listed is a 404 - the eval never touches the network.
- `domain`, `linkedinUrl` may be `null` when the article/site has none.
- `founders` is what the company site names (not the article), `[]` when none.

## CLI options

| Option | Default | Meaning |
| --- | --- | --- |
| `--runs N` | `5` | number of repeated runs (keep >= 5 for comparison) |
| `--model <id>` | `$LLM_MODEL` / `gemini-3.5-flash-lite` | exact LLM model id |
| `--dataset <path>` | `evals/dataset/funding-30.json` if present, else the synthetic set | dataset JSON |
| `--results <dir>` | `evals/results/` | where runs are saved |
| `--no-save` | - | do not persist this run |

Results are saved as `evals/results/latest.json` plus a timestamped copy; the
next invocation prints the table against `latest.json`.

## Layout

```
evals/
  cli.ts                     argument parsing, live LLM wiring, table output
  lib/dataset.ts             zod schema for labeled cases
  lib/replay.ts              recorded-page HttpGetter (no network)
  lib/run.ts                 one case through extract -> resolve -> enrich
  lib/score.ts               per-case checks, per-run metrics, aggregation
  lib/report.ts              comparison table + saved runs
  lib/evaluate.ts            N runs over the dataset
  fixtures/synthetic/        committed fake dataset
  dataset/                   (gitignored) real hand-labeled set
  results/                   (gitignored) saved runs
```
