// Shared foundations: configuration, translations, caching, Jellyfin API access and URL helpers.
window.ImdbHeatmapApp = window.ImdbHeatmapApp || {};

(function (app) {
    'use strict';

    const INVERTED_KEY = 'jf-imdb-episodes-grid-inverted-v1';
    const I18N_KEY = 'jf-imdb-episodes-grid-i18n-v1';
    const HOUR_MS = 3600000;

    const config = {
        enableHeatmap: true,
        enableChart: true,
        datasetBaseUrl: 'https://cdn.jsdelivr.net/gh/ya0903/imdb-episode-dataset@main/data/shows',
        cacheTtlHours: 24,
        invertGridDefault: false,
        language: 'auto'
    };

    // English defaults, used until the server translations are loaded
    const i18n = {
        Title: 'IMDb Episodes Grid',
        Grid: 'Grid',
        Chart: 'Chart',
        Season: 'Season',
        SeasonShort: 'S',
        EpisodeShort: 'E',
        EpisodeCumulative: 'Cumulative Episode',
        ImdbRating: 'IMDb Rating',
        Average: 'Avg',
        Trend: 'Trend',
        GlobalTrend: 'Global Trend',
        InvertAxes: 'Invert grid axes',
        NoSynopsis: 'No synopsis available.',
        Loading: 'Loading...',
        ViewEpisode: 'View Episode',
        OpenOnImdb: 'Open on IMDb'
    };

    const log = (...args) => console.log('[JF-IEG]', ...args);
    const warn = (...args) => console.warn('[JF-IEG]', ...args);

    /** Runs an async loader once and shares its result; a failure is forgotten so the next call retries. */
    const once = load => {
        let pending = null;
        return () => {
            if (!pending) {
                pending = load().catch(e => {
                    pending = null;
                    throw e;
                });
            }
            return pending;
        };
    };

    // --- Browser storage (may be unavailable or full, which must never break the page) ---

    function readStorage(storage, key) {
        try {
            return JSON.parse(window[storage].getItem(key));
        } catch {
            return null;
        }
    }

    function writeStorage(storage, key, value) {
        try {
            window[storage].setItem(key, JSON.stringify(value));
        } catch { }
    }

    /** Returns the cached value (which may be null), or undefined when missing or expired. */
    function cacheGet(key) {
        const entry = readStorage('sessionStorage', key);
        return entry && Date.now() <= entry.e ? entry.v : undefined;
    }

    function cacheSet(key, value) {
        writeStorage('sessionStorage', key, { v: value, e: Date.now() + config.cacheTtlHours * HOUR_MS });
    }

    function getInverted() {
        const stored = readStorage('localStorage', INVERTED_KEY);
        return stored === null ? config.invertGridDefault : stored === true;
    }

    const setInverted = inverted => writeStorage('localStorage', INVERTED_KEY, inverted);

    // --- Jellyfin API ---

    /** The Jellyfin web client's API client, or null until the user is signed in. */
    function client() {
        const c = window.ApiClient;
        const ready = c
            && typeof c.getJSON === 'function'
            && typeof c.getUrl === 'function'
            && typeof c.accessToken === 'function'
            && c.accessToken();
        return ready ? c : null;
    }

    async function api(path) {
        const c = client();
        if (!c) throw new Error('ApiClient not ready');
        return c.getJSON(c.getUrl(path));
    }

    // --- URLs ---

    /** Reads a parameter from the query string, or from the hash route used by Jellyfin web. */
    function urlParam(name) {
        const fromQuery = new URLSearchParams(location.search).get(name);
        if (fromQuery) return fromQuery;
        const match = location.hash.match(new RegExp('[?&]' + name + '=([^&]+)'));
        return match ? decodeURIComponent(match[1]) : '';
    }

    const itemIdFromUrl = () => urlParam('id');
    const serverIdFromUrl = () => urlParam('serverId');

    function webRoot() {
        const match = location.pathname.match(/^(.*\/web\/)(?:index\.html)?$/i);
        return match ? match[1] : '/web/';
    }

    const detailsHash = (id, serverId) => '/details?id=' + encodeURIComponent(id) + '&serverId=' + encodeURIComponent(serverId);
    const detailsUrl = (id, serverId) => location.origin + webRoot() + '#' + detailsHash(id, serverId);
    const imdbTitleUrl = imdbId => 'https://www.imdb.com/title/' + encodeURIComponent(imdbId) + '/';

    // --- Plugin configuration and translations ---

    function applyConfig(res) {
        config.enableHeatmap = res.EnableHeatmap !== false;
        config.enableChart = res.EnableChart !== false;
        config.invertGridDefault = res.InvertGridDefault === true;
        if (res.DatasetBaseUrl) config.datasetBaseUrl = res.DatasetBaseUrl.replace(/\/+$/, '');
        if (res.CacheTtlHours) config.cacheTtlHours = res.CacheTtlHours;
        if (res.Language) config.language = res.Language;
    }

    async function loadTranslations() {
        const lang = config.language === 'auto' ? (navigator.language || 'en') : config.language;
        const data = await api('ImdbHeatmap/Translations?lang=' + encodeURIComponent(lang));
        Object.assign(i18n, data);
        writeStorage('localStorage', I18N_KEY, { lang, data });
    }

    let configPromise = null;

    /** Loads the configuration once, as soon as the user is signed in. Never rejects: defaults apply on failure. */
    function ensureConfig() {
        if (configPromise) return configPromise;
        if (!client()) return Promise.resolve();
        configPromise = api('ImdbHeatmap/Config')
            .then(applyConfig)
            .then(loadTranslations)
            .catch(e => warn('Failed to load plugin config/translations, using defaults', e));
        return configPromise;
    }

    // Apply the last translations we saw right away so the UI doesn't flash English first
    const cachedTranslations = readStorage('localStorage', I18N_KEY);
    if (cachedTranslations) Object.assign(i18n, cachedTranslations.data);

    Object.assign(app, {
        config,
        i18n,
        log,
        warn,
        once,
        cacheGet,
        cacheSet,
        getInverted,
        setInverted,
        client,
        api,
        itemIdFromUrl,
        serverIdFromUrl,
        webRoot,
        detailsHash,
        detailsUrl,
        imdbTitleUrl,
        ensureConfig
    });
})(window.ImdbHeatmapApp);
