'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loadApp = require('./load-app');

test('once shares a success but retries after a failure', async () => {
    const { once } = loadApp();
    const outcomes = [Promise.reject(new Error('offline')), Promise.resolve('loaded')];
    const load = once(() => outcomes.shift());
    await assert.rejects(load(), /offline/);
    assert.equal(await load(), 'loaded');
    assert.equal(await load(), 'loaded');
    assert.equal(outcomes.length, 0);
});

test('cached values expire after the configured time', () => {
    const app = loadApp();
    app.config.cacheTtlHours = 1;
    app.cacheSet('kept', null);
    assert.equal(app.cacheGet('kept'), null);
    assert.equal(app.cacheGet('missing'), undefined);
    app.config.cacheTtlHours = -1;
    app.cacheSet('expired', 1);
    assert.equal(app.cacheGet('expired'), undefined);
});

test('the grid orientation follows the configuration until the user picks one', () => {
    const app = loadApp();
    app.config.invertGridDefault = true;
    assert.equal(app.getInverted(), true);
    app.setInverted(false);
    assert.equal(app.getInverted(), false);
});

test('ensureConfig applies the server configuration and translations', async () => {
    const app = loadApp({
        getJSON: async url => url.includes('Translations')
            ? { Season: url.endsWith('lang=fr') ? 'Saison' : 'Season' }
            : { EnableChart: false, InvertGridDefault: true, ShowSpecials: true, DatasetBaseUrl: 'https://example.test/shows//', Language: 'fr' }
    });
    await app.ensureConfig();
    assert.equal(app.config.enableChart, false);
    assert.equal(app.config.enableHeatmap, true);
    assert.equal(app.config.invertGridDefault, true);
    assert.equal(app.config.showSpecials, true);
    assert.equal(app.config.datasetBaseUrl, 'https://example.test/shows');
    assert.equal(app.i18n.Season, 'Saison');
});

test('nothing is requested until the user is signed in', async () => {
    let requests = 0;
    const app = loadApp({ token: '', getJSON: async () => { requests++; return {}; } });
    await app.ensureConfig();
    await assert.rejects(app.api('Items/1'), /not ready/);
    assert.equal(requests, 0);
});

test('translations default to the browser language', async () => {
    const urls = [];
    const app = loadApp({ getJSON: async url => { urls.push(url); return {}; } });
    await app.ensureConfig();
    assert.deepEqual(urls, ['ImdbHeatmap/Config', 'ImdbHeatmap/Translations?lang=en']);
});

test('links point to the item in this Jellyfin, or to IMDb', () => {
    const at = pathname => loadApp({ location: { pathname } });
    assert.equal(at('/web/index.html').detailsUrl('a b', 's'), 'http://jellyfin/web/#/details?id=a%20b&serverId=s');
    assert.equal(at('/media/web/').detailsUrl('a', 's'), 'http://jellyfin/media/web/#/details?id=a&serverId=s');
    assert.equal(at('/web/').imdbTitleUrl('tt1'), 'https://www.imdb.com/title/tt1/');
});

test('the item is read from the query string or the hash route', () => {
    const ids = location => { const app = loadApp({ location }); return [app.itemIdFromUrl(), app.serverIdFromUrl()]; };
    assert.deepEqual(ids({ hash: '#/details?id=a%20b&serverId=s' }), ['a b', 's']);
    assert.deepEqual(ids({ search: '?id=q&serverId=s' }), ['q', 's']);
    assert.deepEqual(ids({ hash: '#/home' }), ['', '']);
});

test('season headers are short', () => {
    const { seasonShortName } = loadApp();
    assert.deepEqual([2, 0].map(seasonShortName), ['S2', 'SP']);
});
