# PhinD

Find your PhD in AI/ML and Computational Biology: <https://baksho.github.io/PhinD/>

A static map of doctoral programs, positions, research labs, deadlines and conferences in AI/ML
and computational biology, worldwide. No server, database or API key.

## Data

`site/data/entries.json` is maintained by hand. Every entry has:

- `country`: the name used by the map, for entries that have coordinates
- `source`: a page run by the organisation (for some conferences, its official submission system)
- `checked`: the date of the copy that was read
- `via`: `page` (the page was opened and read; shown as "Official") or `search excerpt` (only an excerpt was read; shown as "Unconfirmed")

Lab entries only record that the official site was reachable.

Nothing updates automatically. A passed deadline is shown as closed, but new calls and
changed dates appear only when the file is edited. This is a partial list.

## Run locally

```bash
python -m unittest discover -s tests
python -m http.server -d site 8000
```

## Publish

**Settings → Pages → Build and deployment → Source: GitHub Actions**, then run
**Actions → Test and deploy**.

Borders are from Natural Earth via `world-atlas`. Vendored library licences are in `site/vendor/`.

## Contributors

- Suvinava ([@baksho](https://github.com/baksho))
