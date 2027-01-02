// Shared foundations: configuration, translations, caching, Jellyfin API access and URL helpers.

/** The parts of the Jellyfin web client's API client that we use. */
interface ApiClient {
    getJSON(url: string): Promise<unknown>;
    getUrl(path: string): string;
    accessToken(): string | null;
    getCurrentUserId?(): string | null;
}

/** PluginConfiguration.cs, as serialized by the server. */
interface ServerConfig {
    EnableHeatmap?: boolean;
    EnableChart?: boolean;
    DatasetBaseUrl?: string;
    CacheTtlHours?: number;
    InvertGridDefault?: boolean;
    Language?: string;
}

declare global {
    interface Window {
        ApiClient?: ApiClient;
    }
}

type StorageName = 'localStorage' | 'sessionStorage';

const INVERTED_KEY = 'jf-imdb-episodes-grid-inverted-v1';
const I18N_KEY = 'jf-imdb-episodes-grid-i18n-v1';
const HOUR_MS = 3600000;

export const config = {
    enableHeatmap: true,
    enableChart: true,
    datasetBaseUrl: 'https://cdn.jsdelivr.net/gh/ya0903/imdb-episode-dataset@main/data/shows',
    cacheTtlHours: 24,
    invertGridDefault: false,
    language: 'auto'
};

// English defaults, used until the server translations are loaded
export const i18n = {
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

export const log = (...args: unknown[]) => console.log('[JF-IEG]', ...args);
export const warn = (...args: unknown[]) => console.warn('[JF-IEG]', ...args);

/** Runs an async loader once and shares its result; a failure is forgotten so the next call retries. */
export function once<T>(load: () => Promise<T>): () => Promise<T> {
    let pending: Promise<T> | null = null;
    return () => {
        if (!pending) {
            pending = load().catch(e => {
                pending = null;
                throw e;
            });
        }
        return pending;
    };
}

// --- Browser storage (may be unavailable or full, which must never break the page) ---

function readStorage(storage: StorageName, key: string) {
    try {
        return JSON.parse(window[storage].getItem(key) ?? 'null');
    } catch {
        return null;
    }
}

function writeStorage(storage: StorageName, key: string, value: unknown) {
    try {
        window[storage].setItem(key, JSON.stringify(value));
    } catch { }
}

/** Returns the cached value (which may be null), or undefined when missing or expired. */
export function cacheGet<T>(key: string): T | undefined {
    const entry = readStorage('sessionStorage', key);
    return entry && Date.now() <= entry.e ? entry.v : undefined;
}

export function cacheSet(key: string, value: unknown) {
    writeStorage('sessionStorage', key, { v: value, e: Date.now() + config.cacheTtlHours * HOUR_MS });
}

export function getInverted(): boolean {
    const stored = readStorage('localStorage', INVERTED_KEY);
    return stored === null ? config.invertGridDefault : stored === true;
}

export const setInverted = (inverted: boolean) => writeStorage('localStorage', INVERTED_KEY, inverted);

// --- Jellyfin API ---

/** The Jellyfin web client's API client, or null until the user is signed in. */
export function client(): ApiClient | null {
    const c = window.ApiClient;
    const ready = c
        && typeof c.getJSON === 'function'
        && typeof c.getUrl === 'function'
        && typeof c.accessToken === 'function'
        && c.accessToken();
    return ready ? c : null;
}

/** Requests a path from the server, trusting it to answer with a T. */
export async function api<T>(path: string): Promise<T> {
    const c = client();
    if (!c) throw new Error('ApiClient not ready');
    return c.getJSON(c.getUrl(path)) as Promise<T>;
}

// --- URLs ---

/** Reads a parameter from the query string, or from the hash route used by Jellyfin web. */
function urlParam(name: string) {
    const fromQuery = new URLSearchParams(location.search).get(name);
    if (fromQuery) return fromQuery;
    const match = location.hash.match(new RegExp('[?&]' + name + '=([^&]+)'));
    return match ? decodeURIComponent(match[1]!) : '';
}

export const itemIdFromUrl = () => urlParam('id');
export const serverIdFromUrl = () => urlParam('serverId');

export function webRoot(): string {
    const match = location.pathname.match(/^(.*\/web\/)(?:index\.html)?$/i);
    return match ? match[1]! : '/web/';
}

export const detailsHash = (id: string, serverId: string) => '/details?id=' + encodeURIComponent(id) + '&serverId=' + encodeURIComponent(serverId);
export const detailsUrl = (id: string, serverId: string) => location.origin + webRoot() + '#' + detailsHash(id, serverId);
export const imdbTitleUrl = (imdbId: string) => 'https://www.imdb.com/title/' + encodeURIComponent(imdbId) + '/';

// --- Plugin configuration and translations ---

function applyConfig(res: ServerConfig) {
    config.enableHeatmap = res.EnableHeatmap !== false;
    config.enableChart = res.EnableChart !== false;
    config.invertGridDefault = res.InvertGridDefault === true;
    if (res.DatasetBaseUrl) config.datasetBaseUrl = res.DatasetBaseUrl.replace(/\/+$/, '');
    if (res.CacheTtlHours) config.cacheTtlHours = res.CacheTtlHours;
    if (res.Language) config.language = res.Language;
}

async function loadTranslations() {
    const lang = config.language === 'auto' ? (navigator.language || 'en') : config.language;
    const data = await api<Partial<typeof i18n>>('ImdbHeatmap/Translations?lang=' + encodeURIComponent(lang));
    Object.assign(i18n, data);
    writeStorage('localStorage', I18N_KEY, { lang, data });
}

let configPromise: Promise<void> | null = null;

/** Loads the configuration once, as soon as the user is signed in. Never rejects: defaults apply on failure. */
export function ensureConfig(): Promise<void> {
    if (configPromise) return configPromise;
    if (!client()) return Promise.resolve();
    configPromise = api<ServerConfig>('ImdbHeatmap/Config')
        .then(applyConfig)
        .then(loadTranslations)
        .catch(e => warn('Failed to load plugin config/translations, using defaults', e));
    return configPromise;
}

// Apply the last translations we saw right away so the UI doesn't flash English first
const cachedTranslations = readStorage('localStorage', I18N_KEY);
if (cachedTranslations) Object.assign(i18n, cachedTranslations.data);
