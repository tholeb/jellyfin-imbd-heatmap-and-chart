'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loadApp = require('./load-app');
const { plain } = loadApp;

const response = (status, body) => ({ ok: status < 400, status, json: async () => body });
const noLibrary = { seasonsByNum: {}, seasonIds: {} };

test('toRating only accepts ratings in ]0, 10]', () => {
    const { toRating } = loadApp();
    assert.deepEqual([8.5, '7.1', 10, 0.5].map(toRating), [8.5, 7.1, 10, 0.5]);
    assert.deepEqual([0, -1, 10.1, null, undefined, '', 'N/A'].map(toRating), Array(7).fill(null));
});

test('imdbIdOf finds the provider id whatever its case, and adds the missing prefix', () => {
    const { imdbIdOf } = loadApp();
    assert.equal(imdbIdOf({ ProviderIds: { Tmdb: '1', Imdb: 'tt42' } }), 'tt42');
    assert.equal(imdbIdOf({ ProviderIds: { imdb: ' 42 ' } }), 'tt42');
    assert.equal(imdbIdOf({ ProviderIds: { Tmdb: '1' } }), '');
    assert.equal(imdbIdOf({}), '');
});

test('parseDataset reads every known id field and ignores invalid seasons and episodes', () => {
    const { parseDataset } = loadApp();
    const seasons = {
        1: { 1: { r: '8.5', i: 'tt1' }, 2: { r: 0, id: '2' }, 3: { imdb: 'tt3' }, 4: { imdbId: 'tt4' }, 5: null, 0: { r: 5 }, x: { r: 5 } },
        2: {},
        500: { 1: { r: 6 } },
        0: { 1: { r: 5 } },
        501: { 1: { r: 5 } },
        '1.5': { 1: { r: 5 } },
        specials: { 1: { r: 5 } }
    };
    assert.deepEqual(plain(parseDataset({ seasons })), {
        1: [
            { episode: 1, rating: 8.5, id: 'tt1' },
            { episode: 2, rating: null, id: 'tt2' },
            { episode: 3, rating: null, id: 'tt3' },
            { episode: 4, rating: null, id: 'tt4' },
            { episode: 5, rating: null, id: '' }
        ],
        500: [{ episode: 1, rating: 6, id: '' }]
    });
});

test('parseDataset returns null when there is nothing to show', () => {
    const { parseDataset } = loadApp();
    [null, [], 'x', {}, { seasons: [] }, { seasons: {} }, { seasons: { 1: {} } }].forEach(show => assert.equal(parseDataset(show), null));
});

test('fetchDataset remembers that a series has no dataset', async () => {
    let requests = 0;
    const { fetchDataset } = loadApp({ fetch: async () => { requests++; return response(404); } });
    assert.equal(await fetchDataset('tt1'), null);
    assert.equal(await fetchDataset('tt1'), null);
    assert.equal(requests, 1);
});

test('fetchDataset retries after a server error', async () => {
    const responses = [response(500), response(200, { seasons: { 1: { 1: { r: 8 } } } })];
    const { fetchDataset } = loadApp({ fetch: async () => responses.shift() });
    await assert.rejects(fetchDataset('tt1'), /dataset 500/);
    assert.equal((await fetchDataset('tt1'))[1][0].rating, 8);
});

test('mergeSeasons prefers the dataset and fills the gaps from the library', () => {
    const { mergeSeasons, groupLibraryEpisodes } = loadApp();
    const dataset = { 1: [{ episode: 2, rating: 9, id: 'tt2' }, { episode: 1, rating: null, id: '' }], 10: [{ episode: 1, rating: 5, id: '' }] };
    const seasonsByNum = groupLibraryEpisodes([
        { Id: 'a', ParentIndexNumber: 1, IndexNumber: 1, Name: 'One', CommunityRating: 7, ProviderIds: { Imdb: 'tt1' }, PremiereDate: '2020' },
        { Id: 'b', ParentIndexNumber: 1, IndexNumber: 2, Name: 'Two', CommunityRating: 6 },
        { Id: 'c', ParentIndexNumber: 2, IndexNumber: 1, Name: 'Other' },
        { Id: 'special', ParentIndexNumber: 0, IndexNumber: 1 },
        { Id: 'unnumbered', ParentIndexNumber: 1 },
        { Id: 'no season', IndexNumber: 1 },
        { Id: 'episode 0', ParentIndexNumber: 1, IndexNumber: 0 },
        { Id: 'negative', ParentIndexNumber: -1, IndexNumber: 1 }
    ]);
    assert.deepEqual(plain(mergeSeasons(dataset, { seasonsByNum, seasonIds: { 1: 's1' } })), [
        {
            num: 1,
            seasonJfId: 's1',
            episodes: [
                { ep: 1, rating: 7, imdbEpId: 'tt1', jfId: 'a', name: 'One', airDate: '2020' },
                { ep: 2, rating: 9, imdbEpId: 'tt2', jfId: 'b', name: 'Two', airDate: '' }
            ]
        },
        { num: 2, seasonJfId: '', episodes: [{ ep: 1, rating: null, imdbEpId: '', jfId: 'c', name: 'Other', airDate: '' }] },
        { num: 10, seasonJfId: '', episodes: [{ ep: 1, rating: 5, imdbEpId: '', jfId: '', name: '', airDate: '' }] }
    ]);
});

test('a multi-episode file covers each of its episodes, within reason', () => {
    const { mergeSeasons, groupLibraryEpisodes } = loadApp();
    const episodesOf = item => mergeSeasons(null, { seasonsByNum: groupLibraryEpisodes([{ Id: 'a', ParentIndexNumber: 1, ...item }]), seasonIds: {} })[0].episodes;
    assert.deepEqual(plain(episodesOf({ IndexNumber: 3, IndexNumberEnd: 4 }).map(e => [e.ep, e.jfId])), [[3, 'a'], [4, 'a']]);
    assert.equal(episodesOf({ IndexNumber: 3, IndexNumberEnd: 1 }).length, 1);
    assert.equal(episodesOf({ IndexNumber: 1, IndexNumberEnd: 99999 }).length, 201);
});

test('loadSeasons still shows the dataset when the library request fails, and vice versa', async () => {
    const dataset = response(200, { seasons: { 1: { 1: { r: 8 } } } });
    const libraryDown = loadApp({ fetch: async () => dataset, getJSON: async url => { if (url.includes('Shows/')) throw new Error(); return {}; } });
    assert.equal((await libraryDown.loadSeasons('id', 'tt1'))[0].episodes[0].rating, 8);

    const episodes = { Items: [{ Id: 'a', ParentIndexNumber: 1, IndexNumber: 1, CommunityRating: 7 }] };
    const datasetDown = loadApp({ fetch: async () => { throw new Error(); }, getJSON: async url => url.includes('/Episodes') ? episodes : {} });
    assert.equal((await datasetDown.loadSeasons('id', 'tt1'))[0].episodes[0].rating, 7);
});

test('mergeSeasons returns nothing without any source', () => {
    assert.deepEqual(plain(loadApp().mergeSeasons(null, noLibrary)), []);
});

test('loadSeasons links library seasons, and does not cache a library with missing links', async () => {
    let seasons = null;
    const app = loadApp({
        fetch: async () => response(404),
        getJSON: async url => {
            if (url.includes('/Episodes')) return { Items: [{ Id: 'a', ParentIndexNumber: 1, IndexNumber: 1 }] };
            if (url.includes('/Seasons') && !seasons) throw new Error();
            return seasons || {};
        }
    });
    assert.equal((await app.loadSeasons('id', 'tt1'))[0].seasonJfId, '');
    seasons = { Items: [{ Id: 's0', IndexNumber: 0 }, { Id: 's1', IndexNumber: 1 }] };
    assert.equal((await app.loadSeasons('id', 'tt1'))[0].seasonJfId, 's1');
});

test('specials are only shown when enabled, after the other seasons', () => {
    const app = loadApp();
    const library = {
        seasonsByNum: app.groupLibraryEpisodes([
            { Id: 'special', ParentIndexNumber: 0, IndexNumber: 1, CommunityRating: 7 },
            { Id: 'a', ParentIndexNumber: 1, IndexNumber: 1 },
            { Id: 'b', ParentIndexNumber: 2, IndexNumber: 1 }
        ]),
        seasonIds: { 0: 's0' }
    };
    const shown = () => plain(app.mergeSeasons(null, library).map(s => [s.num, s.seasonJfId, s.episodes[0].jfId]));
    assert.deepEqual(shown(), [[1, '', 'a'], [2, '', 'b']]);
    app.config.showSpecials = true;
    assert.deepEqual(shown(), [[1, '', 'a'], [2, '', 'b'], [0, 's0', 'special']]);
});

test('every series has its own requests and cache', async () => {
    const urls = [];
    const app = loadApp({
        fetch: async url => { urls.push(url); return response(200, { seasons: { 1: { 1: { i: url } } } }); },
        getJSON: async url => { urls.push(url); return { Id: url, Items: [{ Id: url, ParentIndexNumber: 1, IndexNumber: 1, IndexNumberEnd: 1 }] }; }
    });
    app.config.datasetBaseUrl = 'https://example.test';
    for (const id of ['a', 'b', 'a']) {
        assert.equal((await app.fetchDataset('tt' + id))[1][0].id, `tthttps://example.test/tt${id}.json`);
        assert.equal((await app.fetchItem(id)).Id, `Items/${id}?Fields=ProviderIds`);
        assert.match((await app.loadSeasons(id, 'tt' + id))[0].episodes[0].jfId, new RegExp(`^Shows/${id}/Episodes`));
    }
    assert.equal(new Set(urls).size, urls.length, 'nothing is requested twice');
});
