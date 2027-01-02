// Root component, and mounting it into Jellyfin's series pages as the user navigates. The entry point of the script.

import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { RatingChart } from '../Chart/chart';
import { HeatmapGrid } from '../Heatmap/heatmap';
import { client, config, detailsHash, ensureConfig, i18n, imdbTitleUrl, itemIdFromUrl, log, serverIdFromUrl, warn, webRoot } from './core';
import { fetchItem, imdbIdOf, loadSeasons, type Season } from './data';
import { hidePopover, isInsidePopover } from './popover';

const STYLE_ID = 'jf-imdb-episodes-grid-style-v8';
const ROOT_SELECTOR = '[data-jf-ieg-root="1"]';

const WATCHDOG_MS = 800;
const OBSERVER_IDLE_MS = 250;
const REMOUNT_DELAY_MS = 250;
const NAVIGATION_RUNS_MS = [0, 350, 900];
const RETRY_MS = 5000;
// The page fills in progressively: wait for the IMDb link, which shows up last, but not for too long
const TARGET_POLL_MS = 250;
const IMDB_LINK_WAIT_MS = 2200;
const TARGET_WAIT_MS = 12000;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// --- Root component ---

interface Series {
    itemId: string;
    imdbId: string;
    serverId: string;
    seriesName: string;
}

function HeatmapApp({ itemId, imdbId, serverId, seriesName }: Series) {
    const [expanded, setExpanded] = useState(false);
    const [seasons, setSeasons] = useState<Season[] | null>(null);
    const [activeTab, setActiveTab] = useState('grid');
    const isLoadStarted = useRef(false);

    // Data is only loaded the first time the panel is opened
    const toggleExpanded = () => {
        if (!isLoadStarted.current) {
            isLoadStarted.current = true;
            loadSeasons(itemId, imdbId).then(setSeasons).catch(e => {
                warn('Load error', e);
                setSeasons([]);
            });
        }
        setExpanded(!expanded);
    };

    const renderBody = () => {
        if (!seasons) return <div class="jf-ieg-status">{i18n.Loading}</div>;

        const hasData = seasons.some(s => s.episodes.some(e => e.rating != null || e.name || e.jfId));
        if (!hasData) {
            return (
                <a class="jf-ieg-link emby-button button-link" href={imdbTitleUrl(imdbId) + 'ratings/'} target="_blank" rel="noopener noreferrer">
                    {i18n.Title}
                </a>
            );
        }

        const tabs = [
            config.enableHeatmap && {
                id: 'grid',
                label: i18n.Grid,
                className: 'jf-ieg-tab-content',
                content: <HeatmapGrid seasons={seasons} imdbId={imdbId} serverId={serverId} seriesName={seriesName} />
            },
            config.enableChart && {
                id: 'chart',
                label: i18n.Chart,
                className: 'jf-ieg-tab-content jf-ieg-chart-container',
                content: <RatingChart seasons={seasons} serverId={serverId} />
            }
        ].filter(tab => !!tab);
        const active = tabs.find(t => t.id === activeTab) || tabs[0];

        // Every tab stays reachable with Tab, as TV remotes skip elements that are not focusable
        const moveBetweenTabs = (e: KeyboardEvent) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            const next = step && tabs[tabs.findIndex(t => t === active) + step];
            if (!next) return;
            e.preventDefault();
            e.stopPropagation();
            setActiveTab(next.id);
            document.getElementById(`jf-ieg-${next.id}-tab`)?.focus();
        };

        return (
            <div>
                {tabs.length > 1 && (
                    <div class="jf-ieg-tabs" role="tablist" aria-label={i18n.Title} onKeyDown={moveBetweenTabs}>
                        {tabs.map(tab => (
                            <button type="button"
                                    id={`jf-ieg-${tab.id}-tab`}
                                    class={'jf-ieg-tab-btn ' + (tab === active ? 'active' : '')}
                                    role="tab"
                                    aria-selected={tab === active}
                                    aria-controls={tab === active ? `jf-ieg-${tab.id}-view` : undefined}
                                    onClick={() => setActiveTab(tab.id)}>
                                {tab.label}
                            </button>
                        ))}
                    </div>
                )}
                {active && (
                    <div id={`jf-ieg-${active.id}-view`}
                         key={active.id}
                         class={active.className}
                         {...tabs.length > 1 && { role: 'tabpanel', 'aria-labelledby': `jf-ieg-${active.id}-tab` }}>
                        {active.content}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div class="jf-ieg-box">
            <button type="button" class="jf-ieg-toggle" aria-expanded={expanded} onClick={toggleExpanded}>
                <span class="jf-ieg-toggle-label">{i18n.Title}</span>
                <span class="material-icons jf-ieg-toggle-icon" aria-hidden="true">expand_more</span>
            </button>
            {expanded && (
                <div class="jf-ieg-panel">
                    <div class="jf-ieg-body">{renderBody()}</div>
                </div>
            )}
        </div>
    );
}

// --- Finding our way around Jellyfin's pages ---

const queryAll = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));

const area = (el: Element) => {
    const { width, height } = el.getBoundingClientRect();
    return width * height;
};

function isVisible(el: Element) {
    if (!el.isConnected) return false;
    const { display, visibility, opacity } = getComputedStyle(el);
    const { width, height } = el.getBoundingClientRect();
    return display !== 'none' && visibility !== 'hidden' && opacity !== '0' && width > 2 && height > 2;
}

/** Jellyfin keeps previous pages in the DOM: picks the largest visible match, or else the most recent one. */
function pickCurrent(elements: HTMLElement[]): HTMLElement | null {
    const visible = elements.filter(isVisible);
    return visible.length
        ? visible.reduce((best, el) => area(el) > area(best) ? el : best)
        : elements[elements.length - 1] || null;
}

const isDetailsPage = () => location.hash.includes('/details') && !!itemIdFromUrl();

/** The element to insert our block before: the cast section. */
function findInsertTarget(): Element | null {
    const cast = pickCurrent(queryAll('#castCollapsible'));
    if (cast) return cast;
    const header = pickCurrent(queryAll('#peopleHeader'));
    const section = header?.closest('.verticalSection, .detailVerticalSection, .emby-scroller-container');
    return section && isVisible(section) ? section : null;
}

const hasImdbLink = (imdbId: string) => queryAll('a[href*="imdb.com/"]').some(a => {
    const match = a.getAttribute('href')!.match(/imdb\.com\/(?:[a-z]{2}\/)?title\/(tt\d+)/i);
    return match && match[1] === imdbId && !a.closest(ROOT_SELECTOR) && isVisible(a);
});

// --- Mounting ---

const findBlock = (itemId: string) => queryAll(ROOT_SELECTOR).find(el => el.dataset.itemId === itemId) || null;
const removeBlocks = (except: Element | null = null) => queryAll(ROOT_SELECTOR).forEach(el => {
    if (el === except) return;
    render(null, el); // Lets the components clean up, such as the chart
    el.remove();
});
const isMounted = (itemId: string) => {
    const block = findBlock(itemId);
    return !!block && isVisible(block);
};
const isBlockFor = (block: HTMLElement, imdbId: string, serverId: string) => block.dataset.imdbId === imdbId && block.dataset.serverId === serverId;

function unmount() {
    removeBlocks();
    hidePopover();
}

function injectStylesheet() {
    if (document.getElementById(STYLE_ID)) return;
    const link = document.createElement('link');
    link.id = STYLE_ID;
    link.rel = 'stylesheet';
    link.href = client()?.getUrl('ImdbHeatmap/style.css') ?? webRoot() + '../ImdbHeatmap/style.css';
    document.head.appendChild(link);
}

function createBlock({ itemId, imdbId, serverId }: Series) {
    const block = document.createElement('section');
    block.setAttribute('data-jf-ieg-root', '1');
    Object.assign(block.dataset, { itemId, imdbId, serverId });
    return block;
}

async function mount(target: Element, series: Series) {
    const existing = findBlock(series.itemId);
    if (existing && isBlockFor(existing, series.imdbId, series.serverId)) {
        removeBlocks(existing);
        if (existing.nextSibling !== target) target.before(existing);
        return;
    }

    removeBlocks();
    const block = createBlock(series);
    target.before(block);
    await ensureConfig();
    if (block.isConnected) render(<HeatmapApp {...series} />, block);
}

const failedAt: Record<string, number> = {};
const isRetryBlocked = (itemId: string) => Date.now() - (failedAt[itemId] || 0) < RETRY_MS;

let runSeq = 0;
let targetItemId = '';
let targetSince = 0;

/** Waits for the page to be ready. Returns null on timeout, or as soon as the run is superseded. */
async function waitForTarget(itemId: string, imdbId: string, isCurrent: () => boolean) {
    const started = Date.now();
    if (targetItemId !== itemId) {
        targetItemId = itemId;
        targetSince = started;
    }
    while (Date.now() - started < TARGET_WAIT_MS) {
        if (!isCurrent()) return null;
        const target = findInsertTarget();
        if (target && (hasImdbLink(imdbId) || Date.now() - targetSince >= IMDB_LINK_WAIT_MS)) return target;
        await sleep(TARGET_POLL_MS);
    }
    return isCurrent() ? findInsertTarget() : null;
}

async function showOnSeriesPage(itemId: string, isCurrent: () => boolean) {
    const item = await fetchItem(itemId);
    if (!isCurrent()) return;

    const imdbId = item.Type === 'Series' ? imdbIdOf(item) : '';
    if (!imdbId) {
        unmount();
        return;
    }
    const serverId = serverIdFromUrl();
    const block = findBlock(itemId);
    if (!serverId || (block && isBlockFor(block, imdbId, serverId) && isVisible(block))) return;

    const target = await waitForTarget(itemId, imdbId, isCurrent);
    if (target) await mount(target, { itemId, imdbId, serverId, seriesName: item.Name || '' });
}

/** Brings the page in line with the current URL. Each run supersedes the previous one. */
async function run() {
    const seq = ++runSeq;
    injectStylesheet();
    if (!isDetailsPage()) {
        clearNavigationRuns();
        unmount();
        return;
    }
    const itemId = itemIdFromUrl();
    if (isRetryBlocked(itemId)) return;
    try {
        await showOnSeriesPage(itemId, () => seq === runSeq && itemIdFromUrl() === itemId);
    } catch (e) {
        if (!client()) return; // Not signed in yet
        failedAt[itemId] = Date.now();
        warn('Failed to display ratings, will retry', e);
    }
}

// --- Watching navigation ---

let runTimer: number | undefined;
let navigationTimers: number[] = [];
let lastItemId = '';

function scheduleRun(delayMs: number) {
    clearTimeout(runTimer);
    runTimer = window.setTimeout(run, delayMs);
}

function clearNavigationRuns() {
    navigationTimers.forEach(timer => clearTimeout(timer));
    navigationTimers = [];
}

function onNavigate() {
    hidePopover();
    scheduleRun(0);
}

/** Jellyfin may re-render the page and drop our block at any time. */
function remountIfMissing() {
    if (isDetailsPage() && !isMounted(itemIdFromUrl())) scheduleRun(REMOUNT_DELAY_MS);
}

function watchdog() {
    const itemId = isDetailsPage() ? itemIdFromUrl() : '';
    if (!itemId || itemId === lastItemId) {
        remountIfMissing();
        return;
    }
    lastItemId = itemId;
    clearNavigationRuns();
    navigationTimers = NAVIGATION_RUNS_MS.map(delay => window.setTimeout(run, delay));
}

function observePage() {
    let pending: number | undefined;
    new MutationObserver(() => {
        if (pending) return;
        pending = window.setTimeout(() => {
            pending = undefined;
            remountIfMissing();
        }, OBSERVER_IDLE_MS);
    }).observe(document.body, { childList: true, subtree: true });
}

/** Follows links to library items through Jellyfin's router instead of reloading the page. */
function followInternalLink(e: MouseEvent) {
    const link = (e.target as Element).closest<HTMLElement>('a[data-jf-internal-id]');
    if (!link || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    location.hash = detailsHash(link.dataset.jfInternalId!, serverIdFromUrl());
}

function dismissPopover(e: MouseEvent) {
    const target = e.target as Element;
    if (!isInsidePopover(target) && !target.closest(ROOT_SELECTOR)) hidePopover();
}

function dismissWithEscape(e: KeyboardEvent) {
    if (e.key === 'Escape') hidePopover();
}

['hashchange', 'popstate'].forEach(type => window.addEventListener(type, onNavigate, true));
['viewshow', 'viewbeforeshow'].forEach(type => document.addEventListener(type, onNavigate, true));
document.addEventListener('click', dismissPopover, true);
document.addEventListener('click', followInternalLink, true);
document.addEventListener('keydown', dismissWithEscape, true);
if (document.body) observePage();
setInterval(watchdog, WATCHDOG_MS);

log('Script loaded');
ensureConfig();
scheduleRun(0);
