# IMDb Heatmap & Chart Jellyfin Plugin

A plugin for Jellyfin that adds an interactive episode ratings heatmap and cumulative rating trend chart to TV series pages.

The Heatmap design is based on [Damocles-fr/jellyfin-imdb-episodes-heatmap-ratings-grid](https://github.com/Damocles-fr/jellyfin-imdb-episodes-heatmap-ratings-grid).

## 📈 Features

This plugin adds a new tab to the series detail page which displays a heatmap of episode ratings and a chart of cumulative rating trend.

When hovering over an episode, a tooltip is displayed with the episode title, summary and rating.

![Heatmap](images/heatmap.png)

![Chart](images/chart.png)

The plugin is available in English and French. To add your language, copy [`en.json`](Jellyfin.Plugin.ImdbHeatmap/Localization/en.json) to a file named after its two-letter code, translate it, and open a PR: the settings page lists it automatically.


## 📦 Installation & Plugin Updates

Requires Jellyfin 10.11 or later.

To install and receive automatic updates directly inside Jellyfin:

1. Open **Jellyfin Dashboard** → **Plugins** → **Repositories**.
2. Click **+ Add Repository**.
3. Set **Repository Name**: `IMDb Heatmap & Chart`
4. Set **Repository URL**:
   ```
   https://raw.githubusercontent.com/tholeb/jellyfin-imbd-heatmap-and-chart/master/manifest.json
   ```
5. Save, then go to **Catalog** to install the plugin.

## 🔧 Building from source

Requires the .NET SDK (9 or later) and [Node.js](https://nodejs.org) 20 or later with npm.

```bash
dotnet build
```

The client script is written in TypeScript (`Jellyfin.Plugin.ImdbHeatmap/Configuration`). `dotnet build` installs the npm dependencies, type-checks it and compiles it to a single JavaScript file embedded in the plugin.

The client-side logic has unit tests:

```bash
npm ci
npm test
```

CI also installs the built zip on real Jellyfin servers, next to the real JavaScript Injector. To run that check, with Docker and Chrome installed:

```bash
npm ci --prefix tests/server
node tests/server/smoke.js path/to/plugin.zip 10.11.0 screenshots
```

## 🚀 Releasing

1. Every push to `master` updates a pull request with the next version and its changelog, taken from the `feat:`, `fix:` and `perf:` commits since the last release. Merge pull requests without squashing them to keep these commits.
2. Merge that pull request when you want to release. For another version number, edit `build.yaml` and `Directory.Build.props` in it just before, as the next push to `master` rewrites it. Versions have exactly four numbers.
3. This drafts the release on GitHub. Publishing it builds the plugin and adds it to the catalog.

## 💡 Inspiration & Thanks

- [Damocles-fr/jellyfin-imdb-episodes-heatmap-ratings-grid](https://github.com/Damocles-fr/jellyfin-imdb-episodes-heatmap-ratings-grid)
- [ya0903/imdb-episode-dataset](https://github.com/ya0903/imdb-episode-dataset)

---

## AI Usage

This project is completly vibecoded.
