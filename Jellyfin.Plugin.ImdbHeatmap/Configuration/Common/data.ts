// Loads episode ratings from the IMDb dataset and the Jellyfin library, and merges them by season.
import { api, cacheGet, cacheSet, config, ensureConfig, warn } from './core';

export interface Episode {
    ep: number;
    rating: number | null;
    imdbEpId: string;
    jfId: string;
    name: string;
    airDate: string;
}

export interface Season {
    num: number;
    seasonJfId: string;
    episodes: Episode[];
}

/** The fields we read from Jellyfin's BaseItemDto. */
export interface JellyfinItem {
    Id: string;
    Type?: string;
    Name?: string;
    Overview?: string;
    Genres?: string[];
    ProductionYear?: number;
    PremiereDate?: string;
    CommunityRating?: number;
    ProviderIds?: Record<string, string>;
    IndexNumber?: number;
    IndexNumberEnd?: number;
    ParentIndexNumber?: number;
}

interface ItemsResult {
    Items?: JellyfinItem[];
}

interface DatasetEpisode {
    episode: number;
    rating: number | null;
    id: string;
}

interface LibraryEpisode extends Episode {
    /** Last episode covered by the file. */
    epEnd: number;
}

type BySeason<T> = Record<number, T>;
type Dataset = BySeason<DatasetEpisode[]>;

interface Library {
    seasonsByNum: BySeason<LibraryEpisode[]>;
    seasonIds: BySeason<string>;
}

const MAX_SEASONS = 500;
const MAX_EPISODE_SPAN = 200;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function normalizeImdbId(value: unknown) {
    const id = String(value || '').trim();
    return !id || id.startsWith('tt') ? id : 'tt' + id;
}

/** Parses a rating, returning null unless it is in ]0, 10]. */
export function toRating(value: unknown): number | null {
    const n = parseFloat(String(value));
    return n > 0 && n <= 10 ? n : null;
}

export function imdbIdOf(item: Pick<JellyfinItem, 'ProviderIds'>): string {
    const ids = item.ProviderIds || {};
    const key = Object.keys(ids).find(k => k.toLowerCase() === 'imdb');
    return key ? normalizeImdbId(ids[key]) : '';
}

// --- IMDb dataset ---

function parseDatasetEpisode(number: string, data: unknown): DatasetEpisode {
    const d = isObject(data) ? data : {};
    return {
        episode: parseInt(number, 10),
        rating: toRating(d.r),
        id: normalizeImdbId(d.i || d.id || d.imdb || d.imdbId)
    };
}

/** Converts a raw dataset file into { [season]: DatasetEpisode[] }, or null when it holds no episode. */
export function parseDataset(show: unknown): Dataset | null {
    if (!isObject(show) || !isObject(show.seasons)) return null;

    const seasons: Dataset = {};
    Object.entries(show.seasons).forEach(([key, rawEpisodes]) => {
        const num = Number(key);
        if (!Number.isInteger(num) || num < 1 || num > MAX_SEASONS) return;
        const episodes = Object.entries(rawEpisodes || {})
            .map(([number, data]) => parseDatasetEpisode(number, data))
            .filter(e => e.episode > 0);
        if (episodes.length) seasons[num] = episodes;
    });
    return Object.keys(seasons).length ? seasons : null;
}

export async function fetchDataset(imdbId: string): Promise<Dataset | null> {
    const key = 'ieg_ds_v2_' + imdbId;
    const cached = cacheGet<Dataset | null>(key);
    if (cached !== undefined) return cached;

    const res = await fetch(config.datasetBaseUrl + '/' + encodeURIComponent(imdbId) + '.json', { credentials: 'omit' });
    if (!res.ok && res.status !== 404) throw new Error('dataset ' + res.status);

    const seasons = res.ok ? parseDataset(await res.json()) : null;
    cacheSet(key, seasons);
    return seasons;
}

// --- Jellyfin library ---

const inflightItems: Record<string, Promise<JellyfinItem>> = {};

export function fetchItem(id: string): Promise<JellyfinItem> {
    const key = 'ieg_item_' + id;
    const cached = cacheGet<JellyfinItem>(key);
    if (cached) return Promise.resolve(cached);
    return inflightItems[key] ??= api<JellyfinItem>('Items/' + encodeURIComponent(id) + '?Fields=ProviderIds')
        .then(item => {
            cacheSet(key, item);
            return item;
        })
        .finally(() => { delete inflightItems[key]; });
}

/** Last episode covered by a (possibly multi-episode) file. */
function lastEpisodeNumber(first: number, last: number | undefined) {
    return last !== undefined && last >= first ? Math.min(last, first + MAX_EPISODE_SPAN) : first;
}

export function groupLibraryEpisodes(items: JellyfinItem[]): Library['seasonsByNum'] {
    const seasons: Library['seasonsByNum'] = {};
    items.forEach(item => {
        const num = item.ParentIndexNumber;
        const ep = item.IndexNumber;
        if (num == null || !ep || num < 0 || ep < 1) return;
        (seasons[num] ??= []).push({
            ep,
            epEnd: lastEpisodeNumber(ep, item.IndexNumberEnd),
            jfId: item.Id,
            name: item.Name || '',
            airDate: item.PremiereDate || '',
            imdbEpId: imdbIdOf(item),
            rating: toRating(item.CommunityRating)
        });
    });
    return seasons;
}

function indexSeasonIds(items: JellyfinItem[]) {
    const ids: Library['seasonIds'] = {};
    items.forEach(s => { if (s.IndexNumber != null) ids[s.IndexNumber] = s.Id; });
    return ids;
}

async function fetchLibrary(seriesId: string): Promise<Library> {
    const key = 'ieg_jf_v2_' + seriesId;
    const cached = cacheGet<Library>(key);
    if (cached) return cached;

    const base = 'Shows/' + encodeURIComponent(seriesId);
    const [episodes, seasons] = await Promise.all([
        api<ItemsResult>(base + '/Episodes?Fields=ProviderIds,CommunityRating,IndexNumberEnd,ParentIndexNumber,IndexNumber,Name,PremiereDate&EnableImages=false&EnableUserData=false&Limit=20000'),
        // Season ids are only used for links, so carry on without them
        api<ItemsResult>(base + '/Seasons?Fields=IndexNumber&EnableImages=false&EnableUserData=false').catch(() => null)
    ]);

    const library: Library = {
        seasonsByNum: groupLibraryEpisodes(episodes.Items || []),
        seasonIds: indexSeasonIds(seasons?.Items || [])
    };
    if (seasons) cacheSet(key, library);
    return library;
}

// --- Merge ---

const emptyEpisode = (ep: number): Episode => ({ ep, rating: null, imdbEpId: '', jfId: '', name: '', airDate: '' });

function mergeEpisodes(datasetEpisodes: DatasetEpisode[], libraryEpisodes: LibraryEpisode[]) {
    const byNumber: Record<number, Episode> = {};
    datasetEpisodes.forEach(e => {
        byNumber[e.episode] = { ...emptyEpisode(e.episode), rating: e.rating, imdbEpId: e.id };
    });
    libraryEpisodes.forEach(source => {
        for (let n = source.ep; n <= source.epEnd; n++) {
            const target = byNumber[n] ??= emptyEpisode(n);
            target.rating ??= source.rating;
            target.imdbEpId ||= source.imdbEpId;
            target.jfId ||= source.jfId;
            target.name ||= source.name;
            target.airDate ||= source.airDate;
        }
    });
    return Object.values(byNumber).sort((a, b) => a.ep - b.ep);
}

/** Specials come last, so that they don't shift the position of the other episodes. */
const seasonOrder = (num: number) => num || Infinity;

/** Merges both sources into a sorted Season[]. Dataset values win; the library fills the gaps. */
export function mergeSeasons(dataset: Dataset | null, library: Library): Season[] {
    const fromDataset = dataset || {};
    const nums = new Set(Object.keys(fromDataset).concat(Object.keys(library.seasonsByNum)).map(Number));
    return [...nums]
        .filter(num => num <= MAX_SEASONS && (num > 0 || config.showSpecials))
        .sort((a, b) => seasonOrder(a) - seasonOrder(b))
        .map(num => ({
            num,
            seasonJfId: library.seasonIds[num] || '',
            episodes: mergeEpisodes(fromDataset[num] || [], library.seasonsByNum[num] || [])
        }));
}

/** Loads a series' seasons. Either source may fail without preventing the other from being shown. */
export async function loadSeasons(seriesId: string, imdbId: string): Promise<Season[]> {
    await ensureConfig();
    const [library, dataset] = await Promise.all([
        fetchLibrary(seriesId).catch(e => {
            warn('Jellyfin episodes request failed', e);
            return { seasonsByNum: {}, seasonIds: {} };
        }),
        fetchDataset(imdbId).catch(e => {
            warn('IMDb dataset request failed', e);
            return null;
        })
    ]);
    return mergeSeasons(dataset, library);
}
