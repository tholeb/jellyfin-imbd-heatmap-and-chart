// Loads episode ratings from the IMDb dataset and the Jellyfin library, and merges them by season.
//
// Season:  { num, seasonJfId, episodes: Episode[] }
// Episode: { ep, rating, imdbEpId, jfId, name, airDate }
window.ImdbHeatmapApp = window.ImdbHeatmapApp || {};

(function (app) {
    'use strict';

    const MAX_SEASONS = 500;
    const MAX_EPISODE_SPAN = 200;

    const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

    function normalizeImdbId(value) {
        const id = String(value || '').trim();
        return !id || id.startsWith('tt') ? id : 'tt' + id;
    }

    /** Parses a rating, returning null unless it is in ]0, 10]. */
    function toRating(value) {
        const n = parseFloat(value);
        return n > 0 && n <= 10 ? n : null;
    }

    function imdbIdOf(item) {
        const ids = item.ProviderIds || {};
        const key = Object.keys(ids).find(k => k.toLowerCase() === 'imdb');
        return key ? normalizeImdbId(ids[key]) : '';
    }

    // --- IMDb dataset ---

    function parseDatasetEpisode(number, data) {
        const d = data || {};
        return {
            episode: parseInt(number, 10),
            rating: toRating(d.r),
            id: normalizeImdbId(d.i || d.id || d.imdb || d.imdbId)
        };
    }

    /** Converts a raw dataset file into { [season]: DatasetEpisode[] }, or null when it holds no episode. */
    function parseDataset(show) {
        if (!isObject(show) || !isObject(show.seasons)) return null;

        const seasons = {};
        Object.keys(show.seasons).forEach(key => {
            const num = Number(key);
            if (!Number.isInteger(num) || num < 1 || num > MAX_SEASONS) return;
            const episodes = Object.entries(show.seasons[key] || {})
                .map(([number, data]) => parseDatasetEpisode(number, data))
                .filter(e => e.episode > 0);
            if (episodes.length) seasons[num] = episodes;
        });
        return Object.keys(seasons).length ? seasons : null;
    }

    async function fetchDataset(imdbId) {
        const key = 'ieg_ds_v2_' + imdbId;
        const cached = app.cacheGet(key);
        if (cached !== undefined) return cached;

        const res = await fetch(app.config.datasetBaseUrl + '/' + encodeURIComponent(imdbId) + '.json', { credentials: 'omit' });
        if (!res.ok && res.status !== 404) throw new Error('dataset ' + res.status);

        const seasons = res.ok ? parseDataset(await res.json()) : null;
        app.cacheSet(key, seasons);
        return seasons;
    }

    // --- Jellyfin library ---

    const inflightItems = {};

    function fetchItem(id) {
        const key = 'ieg_item_' + id;
        const cached = app.cacheGet(key);
        if (cached) return Promise.resolve(cached);
        if (!inflightItems[key]) {
            inflightItems[key] = app.api('Items/' + encodeURIComponent(id) + '?Fields=ProviderIds')
                .then(item => {
                    app.cacheSet(key, item);
                    return item;
                })
                .finally(() => { delete inflightItems[key]; });
        }
        return inflightItems[key];
    }

    /** Last episode covered by a (possibly multi-episode) file. */
    function lastEpisodeNumber(item) {
        const first = item.IndexNumber;
        const last = item.IndexNumberEnd;
        return last >= first ? Math.min(last, first + MAX_EPISODE_SPAN) : first;
    }

    function groupLibraryEpisodes(items) {
        const seasons = {};
        items.forEach(item => {
            const num = item.ParentIndexNumber;
            if (!(num >= 1 && item.IndexNumber >= 1)) return;
            (seasons[num] = seasons[num] || []).push({
                ep: item.IndexNumber,
                epEnd: lastEpisodeNumber(item),
                jfId: item.Id,
                name: item.Name || '',
                airDate: item.PremiereDate || '',
                imdbEpId: imdbIdOf(item),
                rating: toRating(item.CommunityRating)
            });
        });
        return seasons;
    }

    function indexSeasonIds(items) {
        const ids = {};
        items.forEach(s => { if (s.IndexNumber > 0) ids[s.IndexNumber] = s.Id; });
        return ids;
    }

    async function fetchLibrary(seriesId) {
        const key = 'ieg_jf_' + seriesId;
        const cached = app.cacheGet(key);
        if (cached) return cached;

        const base = 'Shows/' + encodeURIComponent(seriesId);
        const [episodes, seasons] = await Promise.all([
            app.api(base + '/Episodes?Fields=ProviderIds,CommunityRating,IndexNumberEnd,ParentIndexNumber,IndexNumber,Name,PremiereDate&EnableImages=false&EnableUserData=false&Limit=20000'),
            // Season ids are only used for links, so carry on without them
            app.api(base + '/Seasons?Fields=IndexNumber&EnableImages=false&EnableUserData=false').catch(() => null)
        ]);

        const library = {
            seasonsByNum: groupLibraryEpisodes(episodes.Items || []),
            seasonIds: indexSeasonIds((seasons && seasons.Items) || [])
        };
        if (seasons) app.cacheSet(key, library);
        return library;
    }

    // --- Merge ---

    const MERGED_FIELDS = ['rating', 'imdbEpId', 'jfId', 'name', 'airDate'];

    const emptyEpisode = ep => ({ ep, rating: null, imdbEpId: '', jfId: '', name: '', airDate: '' });

    function mergeEpisodes(datasetEpisodes, libraryEpisodes) {
        const byNumber = {};
        datasetEpisodes.forEach(e => {
            byNumber[e.episode] = Object.assign(emptyEpisode(e.episode), { rating: e.rating, imdbEpId: e.id });
        });
        libraryEpisodes.forEach(source => {
            for (let n = source.ep; n <= source.epEnd; n++) {
                const target = byNumber[n] = byNumber[n] || emptyEpisode(n);
                MERGED_FIELDS.forEach(field => { target[field] = target[field] || source[field]; });
            }
        });
        return Object.values(byNumber).sort((a, b) => a.ep - b.ep);
    }

    /** Merges both sources into a sorted Season[]. Dataset values win; the library fills the gaps. */
    function mergeSeasons(dataset, library) {
        const fromDataset = dataset || {};
        const nums = new Set(Object.keys(fromDataset).concat(Object.keys(library.seasonsByNum)).map(Number));
        return [...nums]
            .filter(num => num <= MAX_SEASONS)
            .sort((a, b) => a - b)
            .map(num => ({
                num,
                seasonJfId: library.seasonIds[num] || '',
                episodes: mergeEpisodes(fromDataset[num] || [], library.seasonsByNum[num] || [])
            }));
    }

    /** Loads a series' seasons. Either source may fail without preventing the other from being shown. */
    async function loadSeasons(seriesId, imdbId) {
        await app.ensureConfig();
        const [library, dataset] = await Promise.all([
            fetchLibrary(seriesId).catch(e => {
                app.warn('Jellyfin episodes request failed', e);
                return { seasonsByNum: {}, seasonIds: {} };
            }),
            fetchDataset(imdbId).catch(e => {
                app.warn('IMDb dataset request failed', e);
                return null;
            })
        ]);
        return mergeSeasons(dataset, library);
    }

    Object.assign(app, { toRating, imdbIdOf, parseDataset, fetchDataset, fetchItem, groupLibraryEpisodes, mergeSeasons, loadSeasons });
})(window.ImdbHeatmapApp);
