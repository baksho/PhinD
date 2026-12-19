<div align="center">

<img src="docs/logo-light.svg" alt="PhinD" height="90">

**Find your PhD in AI/ML and Computational Biology.**

An interactive globe of doctoral programmes, positions, research labs, deadlines and conferences,
every entry linked to its official page and stamped with the day it was checked.

[![Live site](https://img.shields.io/badge/live-baksho.github.io%2FPhinD-38d4ff?style=for-the-badge)](https://baksho.github.io/PhinD/)

[![Test and deploy](https://img.shields.io/github/actions/workflow/status/baksho/PhinD/deploy.yml?branch=main&label=test%20%26%20deploy&style=flat-square)](https://github.com/baksho/PhinD/actions)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-3ddc84?style=flat-square)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/baksho/PhinD?style=flat-square&color=b57cff)](https://github.com/baksho/PhinD/commits/main)
![No backend](https://img.shields.io/badge/backend-none-ffb347?style=flat-square)
![Vanilla JS](https://img.shields.io/badge/vanilla-JS-f7df1e?style=flat-square&logo=javascript&logoColor=black)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff6b9d?style=flat-square)

<img src="docs/portal-globe.png" alt="PhinD: a 3D globe of PhD programmes, labs and conferences with a deadline calendar" width="100%">

</div>

## Why

PhD calls, lab pages and conference deadlines are scattered over hundreds of websites.
PhinD puts them on one map, with the deadline of each one on a calendar, so you can see what
is open near you, and what closes next.

## What you get

- **Globe or flat map**, filtered by region (Europe, Middle East, North America, Asia Pacific) or by clicking a country.
- **Four layers** to switch on and off: doctoral programmes, university positions, research labs, conferences.
- **Deadline calendar**: days with a deadline glow, passed ones go dark. Click a day to see what closes then.
- **Conference cards** with dates, area, abstract and full paper deadlines, and a traffic-light for whether submissions are open.
- **Hover a dot** for a card with the key facts and a link to the official site.
- **A living globe**: it turns slowly, glows at the rim, and each light ripples. The night side is shaded from the real clock, and a small station follows a schematic ISS orbit (not a live track).
- **Floating widgets**: next 90 days, entries by country, PhD calls status. Drag them, resize them.
- **Search** across names, cities, countries and areas.

<p align="center">
  <img src="docs/portal-hover.png" alt="Hovering a conference dot opens a card with deadlines and a link to the official site" width="85%">
</p>

## How it stays honest

Every entry in `site/data/entries.json` has a `source` on the organisation's own site, a `checked`
date, and a `via` field: `page` (the official page was opened and read, shown as **Official**) or
`search excerpt` (only an excerpt was seen, shown as **Unconfirmed**). Where a date is not known the
site says N/A instead of guessing. Lab entries only record that the official site was reachable.

Nothing updates automatically, and this is a partial list, not a survey of every lab.
Always check the source page before you apply.

## Contribute

Found a missing lab, a wrong date or a new call? Open an issue or a pull request.

1. Add or fix an entry in `site/data/entries.json`, with its official `source` link and today's date in `checked`.
2. Run `python -m unittest discover -s tests`. The tests check required fields, dates, countries and that sources are official hosts.
3. Open a pull request.

Please do not add email addresses or personal details.

## Run locally

```bash
python -m unittest discover -s tests
python -m http.server -d site 8000
```

Then open <http://localhost:8000>. There is no build step.

## Built with

HTML, CSS and vanilla JavaScript on a canvas, with d3 and topojson (vendored in `site/vendor/`).
Borders are from Natural Earth via `world-atlas`. Deployed with GitHub Pages from **Actions → Test and deploy**.

## Contributors

- Suvinava ([@baksho](https://github.com/baksho))

## Licence

Code is released under the MIT licence (see [`LICENSE`](LICENSE)). Each entry in the data points to the official page it came from.
