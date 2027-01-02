'use strict';

// Installs a built plugin zip on a real Jellyfin server, next to the real JavaScript Injector, and opens a series page.
// Both come from plugin repositories, as they do for users. Only the IMDb ratings are sample data.
//
// Usage: node tests/server/smoke.js ZIP_FILE JELLYFIN_VERSION [SCREENSHOT_DIR]

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const [zipFile, jellyfinVersion, screenshotDir] = process.argv.slice(2);
const ROOT = path.join(__dirname, '../..');
const SERVER = 'http://127.0.0.1:8096';
const REPOSITORY = 'http://127.0.0.1:8097';
const CONTAINER = 'imdb-heatmap-smoke';
const USER = { name: 'smoke', password: 'smoke' };
const PLUGIN = 'IMDb Heatmap & Chart';
const INJECTOR = {
    name: 'JavaScript Injector',
    version: '4.2.0.0',
    repository: 'https://raw.githubusercontent.com/n00bcodr/jellyfin-plugins/main/10.11/manifest.json'
};
const IMDB_ID = 'tt0000001';
const RATINGS = [
    [8.1, 7.9, 8.4, 8.8, 8.3, 9.0, 9.3],
    [8.5, 8.2, 7.4, 8.9, 8.6, 9.1, 8.0, 9.5]
];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(what, check, timeoutMs = 60000) {
    console.log(`Waiting for ${what}`);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const result = await check().catch(() => null);
        if (result) return result;
        await sleep(500);
    }
    throw new Error(`Timed out waiting for ${what}`);
}

// --- Fixtures ---

/** The manifest this release would publish, except that the zip is downloaded from here. */
function buildManifest(dir) {
    const meta = JSON.parse(execFileSync('unzip', ['-p', zipFile, 'meta.json'], { encoding: 'utf8' }));
    const manifestFile = path.join(dir, 'manifest.json');
    fs.copyFileSync(path.join(ROOT, 'manifest.json'), manifestFile);
    execFileSync('python3', [
        path.join(ROOT, '.github/scripts/update_manifest.py'), zipFile, meta.version, `${REPOSITORY}/plugin.zip`, manifestFile
    ], { stdio: 'inherit' });

    const versions = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).find(p => p.guid === meta.guid).versions;
    assert.equal(versions[0].version, meta.version, 'the release is the newest version in the manifest');
    assert.equal(versions.filter(v => v.version === meta.version).length, 1, 'the release has one manifest entry');
    return { manifestFile, version: meta.version };
}

function serveRepository(manifestFile) {
    const files = { '/manifest.json': manifestFile, '/plugin.zip': zipFile };
    const server = http.createServer((req, res) => {
        const file = files[req.url];
        res.writeHead(file ? 200 : 404);
        res.end(file && fs.readFileSync(file));
    });
    return new Promise(resolve => server.listen(8097, '127.0.0.1', () => resolve(server)));
}

function createLibrary(dir) {
    const show = path.join(dir, 'Sample Show (2020)');
    fs.mkdirSync(show, { recursive: true });
    fs.writeFileSync(path.join(show, 'tvshow.nfo'), `<tvshow><title>Sample Show</title><year>2020</year>
        <uniqueid type="imdb" default="true">${IMDB_ID}</uniqueid>
        <actor><name>Sample Actor</name><role>Lead</role></actor></tvshow>`);
    RATINGS.forEach((ratings, s) => {
        const season = path.join(show, `Season 0${s + 1}`);
        fs.mkdirSync(season);
        ratings.forEach((_, e) => {
            const file = path.join(season, `Sample Show S0${s + 1}E0${e + 1}`);
            fs.writeFileSync(`${file}.mkv`, '');
            fs.writeFileSync(`${file}.nfo`, `<episodedetails><title>Episode ${e + 1}</title>
                <season>${s + 1}</season><episode>${e + 1}</episode></episodedetails>`);
        });
    });
}

const dataset = {
    seasons: Object.fromEntries(RATINGS.map((ratings, s) =>
        [s + 1, Object.fromEntries(ratings.map((r, e) => [e + 1, { r }]))]))
};

// --- Jellyfin server ---

let token = '';

async function api(method, url, body) {
    const res = await fetch(SERVER + url, {
        method,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `MediaBrowser Client="Smoke", Device="Smoke", DeviceId="smoke", Version="1.0"${token && `, Token="${token}"`}`
        },
        body: body && JSON.stringify(body)
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text}`);
    return text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
}

const serverReady = () => waitFor('the server', async () => (await api('GET', '/System/Info/Public')).Version);

function startServer(mediaDir) {
    execFileSync('docker', ['run', '--detach', '--name', CONTAINER, '--network', 'host',
        '--volume', `${mediaDir}:/media:ro`, `jellyfin/jellyfin:${jellyfinVersion}`]);
}

async function completeSetup() {
    await waitFor('the setup wizard', async () => { await api('GET', '/Startup/User'); return true; });
    await api('POST', '/Startup/User', { Name: USER.name, Password: USER.password });
    await api('POST', '/Startup/Complete');
    token = (await api('POST', '/Users/AuthenticateByName', { Username: USER.name, Pw: USER.password })).AccessToken;
}

const addLibrary = () => api('POST', '/Library/VirtualFolders?name=Shows&collectionType=tvshows&paths=%2Fmedia&refreshLibrary=true', {
    LibraryOptions: {
        PathInfos: [{ Path: '/media' }],
        TypeOptions: ['Series', 'Season', 'Episode'].map(Type => ({ Type, MetadataFetchers: [], ImageFetchers: [] }))
    }
});

const findPlugin = async name => (await api('GET', '/Plugins')).find(p => p.Name === name);

async function installPlugins(plugins) {
    await api('POST', '/Repositories', plugins.map(p => ({ Name: p.name, Url: p.repository, Enabled: true })));
    for (const { name, version } of plugins) {
        await api('POST', `/Packages/Installed/${encodeURIComponent(name)}?version=${version}`);
        await waitFor(`${name} to be installed`, async () => (await findPlugin(name))?.Version === version);
    }

    execFileSync('docker', ['restart', CONTAINER]);
    await serverReady();
    for (const { name, version } of plugins) {
        const plugin = await waitFor('the plugin list', () => findPlugin(name));
        assert.deepEqual([plugin.Version, plugin.Status], [version, 'Active'], `${name} runs after a restart`);
    }
}

/** Browsers keep the client files, and only download them again when the plugin changes. */
async function checkCaching() {
    for (const file of ['script.js', 'style.css']) {
        const url = `${SERVER}/ImdbHeatmap/${file}`;
        const first = await fetch(url);
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('cache-control'), 'no-cache');
        assert.ok((await first.text()).length > 0);
        const again = await fetch(url, { headers: { 'If-None-Match': first.headers.get('etag') } });
        assert.equal(again.status, 304, `${file} is not sent again when unchanged`);
    }
}

// --- Browser ---

async function signIn(page) {
    await page.goto(`${SERVER}/web/`);
    await page.locator('#txtManualName').fill(USER.name);
    await page.locator('#txtManualPassword').fill(USER.password);
    await page.locator('.manualLoginForm button[type=submit]').click();
    await page.waitForURL(/home/);
}

async function checkSeriesPage(page) {
    await page.route('**/data/shows/*.json', route => route.fulfill({
        status: route.request().url().endsWith(`/${IMDB_ID}.json`) ? 200 : 404,
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: dataset
    }));
    await signIn(page);
    await page.getByRole('link', { name: 'Sample Show' }).filter({ visible: true }).last().click();
    await page.waitForURL(/details/);

    await page.locator('.jf-ieg-toggle').click();
    const cells = page.locator('#jf-ieg-grid-view .jf-ieg-rating[data-jf-internal-id]');
    await cells.first().waitFor();
    const shown = (await cells.allInnerTexts()).map(text => text.trim()).sort();
    assert.deepEqual(shown, RATINGS.flat().map(r => r.toFixed(1)).sort(), 'the grid shows every rating');
    await screenshot(page, 'heatmap');

    await page.locator('.jf-ieg-tab-btn').nth(1).click();
    await page.waitForFunction(count => {
        const canvas = document.querySelector('.jf-ieg-chart-inner canvas');
        const chart = canvas && window.Chart?.getChart(canvas);
        return chart?.data.datasets.flatMap(d => d.data).filter(point => point.seasonNum).length === count;
    }, RATINGS.flat().length);
    await sleep(1500); // Chart.js animates its first drawing
    await screenshot(page, 'chart');
}

async function checkKeyboard(page) {
    const popover = page.locator('#jf-hover-tooltip.visible');
    await page.locator('.jf-ieg-tab-btn').nth(1).focus();
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('tabpanel', { name: 'Grid' }).waitFor();
    assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'Grid');

    await page.keyboard.press('Tab'); // The chart tab, then the axes button and both season links
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    await popover.waitFor();
    assert.match(await popover.innerText(), /S1E1 • Episode 1/);
    assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), `S1E1 • Episode 1: ${RATINGS[0][0]}`);
    await page.keyboard.press('Escape');
    await popover.waitFor({ state: 'hidden' });
}

/** The settings page lists every language, follows the selected one, and saves. */
async function checkSettingsPage(page) {
    await page.goto(`${SERVER}/web/#/configurationpage?name=${encodeURIComponent(PLUGIN)}`);
    const settings = page.locator('#ImdbHeatmapConfigPage').filter({ visible: true });
    const languages = settings.locator('#Language');
    await languages.locator('option[value=fr]').waitFor({ state: 'attached' });
    assert.deepEqual(await languages.locator('option').allInnerTexts(), ['Auto-detect (Browser / Client)', 'English', 'Français']);

    await languages.selectOption('fr');
    await settings.locator('#ShowSpecials').evaluate(box => { box.checked = true; });
    await settings.locator('button[type=submit]').click();
    await settings.getByText('Enregistrer la configuration').waitFor();
    const { Id } = await findPlugin(PLUGIN);
    const config = await api('GET', `/Plugins/${Id}/Configuration`);
    assert.deepEqual([config.Language, config.ShowSpecials, config.EnableChart], ['fr', true, true]);
    if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, `settings-${jellyfinVersion}.png`) });
}

async function screenshot(page, name) {
    if (!screenshotDir) return;
    const block = page.locator('.jf-ieg-box');
    await block.scrollIntoViewIfNeeded();
    await block.screenshot({ path: path.join(screenshotDir, `${name}-${jellyfinVersion}.png`) });
}

async function runBrowser() {
    const browser = await chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'en-US' });
    try {
        await checkSeriesPage(page);
        await checkKeyboard(page);
        await checkSettingsPage(page);
    } catch (e) {
        if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, `failure-${jellyfinVersion}.png`) });
        throw e;
    } finally {
        await browser.close();
    }
}

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imdb-heatmap-smoke-'));
    const mediaDir = path.join(dir, 'media');
    if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
    createLibrary(mediaDir);
    const { manifestFile, version } = buildManifest(dir);
    const repository = await serveRepository(manifestFile);
    try {
        startServer(mediaDir);
        await serverReady();
        await completeSetup();
        await installPlugins([{ name: PLUGIN, version, repository: `${REPOSITORY}/manifest.json` }, INJECTOR]);
        await checkCaching();
        await addLibrary(); // Restarting the server would interrupt the scan
        const series = await waitFor('the library scan', async () =>
            (await api('GET', '/Items?recursive=true&includeItemTypes=Series')).Items[0]);
        await waitFor('the episodes', async () => {
            const scan = (await api('GET', '/ScheduledTasks')).find(task => task.Key === 'RefreshLibrary');
            if (scan.State !== 'Idle') return false;
            if ((await api('GET', `/Shows/${series.Id}/Episodes`)).Items.length === RATINGS.flat().length) return true;
            // Jellyfin 10.11.0 drops the episodes of a new series at the end of the first scan, until the next one
            await api('POST', '/Library/Refresh');
            return false;
        });
        await runBrowser();
        console.log(`${PLUGIN} ${version} works on Jellyfin ${jellyfinVersion}`);
    } catch (e) {
        console.error(execFileSync('docker', ['logs', '--tail', '80', CONTAINER], { encoding: 'utf8' }));
        throw e;
    } finally {
        execFileSync('docker', ['rm', '--force', '--volumes', CONTAINER]);
        repository.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

main().catch(e => {
    console.error(e);
    process.exit(1);
});
