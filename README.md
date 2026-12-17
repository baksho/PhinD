# Dr. Where

Where to do your PhD in ML and biomedical AI: <https://baksho.github.io/dr-where/>

A static map of ML and biomedical AI PhD programmes, labs, deadlines and conferences,
Germany first, then the rest of Europe, the Middle East, North America and Asia-Pacific. No server, database or API key.

## Data

`site/data/entries.json` is maintained by hand. Every entry has:

- `source`: a page run by the organisation (for one conference, its official submission system)
- `checked`: the date of the copy that was read
- `via`: `page` (the page was opened and read) or `search excerpt` (only an excerpt was read)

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
