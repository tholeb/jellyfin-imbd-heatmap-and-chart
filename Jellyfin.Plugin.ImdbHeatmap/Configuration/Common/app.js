// Root component, and mounting it into Jellyfin's series pages as the user navigates. Loaded last.
window.ImdbHeatmapApp = window.ImdbHeatmapApp || {};

(function (app) {
    'use strict';

    const STYLE_ID = 'jf-imdb-episodes-grid-style-v8';
    const ROOT_SELECTOR = '[data-jf-ieg-root="1"]';
    const PREACT_URLS = [
        'https://unpkg.com/htm@3.1.1/preact/standalone.module.js',
        'https://cdn.jsdelivr.net/npm/htm@3.1.1/preact/standalone.module.js'
    ];

    const WATCHDOG_MS = 800;
    const OBSERVER_IDLE_MS = 250;
    const REMOUNT_DELAY_MS = 250;
    const NAVIGATION_RUNS_MS = [0, 350, 900];
    const RETRY_MS = 5000;
    // The page fills in progressively: wait for the IMDb link, which shows up last, but not for too long
    const TARGET_POLL_MS = 250;
    const IMDB_LINK_WAIT_MS = 2200;
    const TARGET_WAIT_MS = 12000;

    const { log, warn } = app;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    // --- Root component ---

    function createHeatmapApp(preact) {
        const { html, useRef, useState } = preact;
        const HeatmapGrid = app.createHeatmapGrid(preact);
        const RatingChart = app.createRatingChart(preact);

        return function HeatmapApp({ itemId, imdbId, serverId, seriesName }) {
            const { i18n, config } = app;
            const [expanded, setExpanded] = useState(false);
            const [seasons, setSeasons] = useState(null);
            const [activeTab, setActiveTab] = useState('grid');
            const isLoadStarted = useRef(false);

            const tabs = [
                config.enableHeatmap && {
                    id: 'grid',
                    label: i18n.Grid,
                    className: 'jf-ieg-tab-content',
                    render: () => html`<${HeatmapGrid} seasons=${seasons} imdbId=${imdbId} serverId=${serverId} seriesName=${seriesName} />`
                },
                config.enableChart && {
                    id: 'chart',
                    label: i18n.Chart,
                    className: 'jf-ieg-tab-content jf-ieg-chart-container',
                    render: () => html`<${RatingChart} seasons=${seasons} serverId=${serverId} />`
                }
            ].filter(Boolean);

            // Data is only loaded the first time the panel is opened
            const toggleExpanded = () => {
                if (!isLoadStarted.current) {
                    isLoadStarted.current = true;
                    app.loadSeasons(itemId, imdbId).then(setSeasons).catch(e => {
                        warn('Load error', e);
                        setSeasons([]);
                    });
                }
                setExpanded(!expanded);
            };

            const renderTabButton = tab => html`
                <button type="button" class=${'jf-ieg-tab-btn ' + (tab.id === activeTab ? 'active' : '')} onClick=${() => setActiveTab(tab.id)}>
                    ${tab.label}
                </button>
            `;

            const renderBody = () => {
                if (!seasons) return html`<div class="jf-ieg-status">${i18n.Loading}</div>`;

                const hasData = seasons.some(s => s.episodes.some(e => e.rating != null || e.name || e.jfId));
                if (!hasData) {
                    return html`
                        <a class="jf-ieg-link emby-button button-link" href=${app.imdbTitleUrl(imdbId) + 'ratings/'} target="_blank" rel="noopener noreferrer">
                            ${i18n.Title}
                        </a>
                    `;
                }

                const tab = tabs.find(t => t.id === activeTab) || tabs[0];
                return html`
                    <div>
                        ${tabs.length > 1 && html`<div class="jf-ieg-tabs">${tabs.map(renderTabButton)}</div>`}
                        ${tab && html`<div id=${`jf-ieg-${tab.id}-view`} key=${tab.id} class=${tab.className}>${tab.render()}</div>`}
                    </div>
                `;
            };

            return html`
                <div class="jf-ieg-box">
                    <button type="button" class="jf-ieg-toggle" aria-expanded=${String(expanded)} onClick=${toggleExpanded}>
                        <span class="jf-ieg-toggle-label">${i18n.Title}</span>
                        <span class="material-icons jf-ieg-toggle-icon" aria-hidden="true">expand_more</span>
                    </button>
                    ${expanded && html`
                        <div class="jf-ieg-panel">
                            <div class="jf-ieg-body">${renderBody()}</div>
                        </div>
                    `}
                </div>
            `;
        };
    }

    const loadPreact = app.once(() => import(PREACT_URLS[0]).catch(() => import(PREACT_URLS[1])));

    const loadComponent = app.once(async () => {
        const preact = await loadPreact();
        return { preact, HeatmapApp: createHeatmapApp(preact) };
    });

    // --- Finding our way around Jellyfin's pages ---

    const queryAll = selector => Array.from(document.querySelectorAll(selector));

    const area = el => {
        const { width, height } = el.getBoundingClientRect();
        return width * height;
    };

    function isVisible(el) {
        if (!el.isConnected) return false;
        const { display, visibility, opacity } = getComputedStyle(el);
        const { width, height } = el.getBoundingClientRect();
        return display !== 'none' && visibility !== 'hidden' && opacity !== '0' && width > 2 && height > 2;
    }

    /** Jellyfin keeps previous pages in the DOM: picks the largest visible match, or else the most recent one. */
    function pickCurrent(elements) {
        const visible = elements.filter(isVisible);
        return visible.length
            ? visible.reduce((best, el) => area(el) > area(best) ? el : best)
            : elements[elements.length - 1] || null;
    }

    const isDetailsPage = () => location.hash.includes('/details') && !!app.itemIdFromUrl();

    /** The element to insert our block before: the cast section. */
    function findInsertTarget() {
        const cast = pickCurrent(queryAll('#castCollapsible'));
        if (cast) return cast;
        const header = pickCurrent(queryAll('#peopleHeader'));
        const section = header && header.closest('.verticalSection, .detailVerticalSection, .emby-scroller-container');
        return section && isVisible(section) ? section : null;
    }

    const hasImdbLink = imdbId => queryAll('a[href*="imdb.com/"]').some(a => {
        const match = a.getAttribute('href').match(/imdb\.com\/(?:[a-z]{2}\/)?title\/(tt\d+)/i);
        return match && match[1] === imdbId && !a.closest(ROOT_SELECTOR) && isVisible(a);
    });

    // --- Mounting ---

    const findBlock = itemId => queryAll(ROOT_SELECTOR).find(el => el.dataset.itemId === itemId) || null;
    const removeBlocks = (except = null) => queryAll(ROOT_SELECTOR).forEach(el => { if (el !== except) el.remove(); });
    const isMounted = itemId => {
        const block = findBlock(itemId);
        return !!block && isVisible(block);
    };
    const isBlockFor = (block, imdbId, serverId) => block.dataset.imdbId === imdbId && block.dataset.serverId === serverId;

    function unmount() {
        removeBlocks();
        app.hidePopover();
    }

    function injectStylesheet() {
        if (document.getElementById(STYLE_ID)) return;
        const client = app.client();
        const link = document.createElement('link');
        link.id = STYLE_ID;
        link.rel = 'stylesheet';
        link.href = client ? client.getUrl('ImdbHeatmap/style.css') : app.webRoot() + '../ImdbHeatmap/style.css';
        document.head.appendChild(link);
    }

    function createBlock({ itemId, imdbId, serverId }) {
        const block = document.createElement('section');
        block.setAttribute('data-jf-ieg-root', '1');
        Object.assign(block.dataset, { itemId, imdbId, serverId });
        return block;
    }

    async function mount(target, series) {
        const existing = findBlock(series.itemId);
        if (existing && isBlockFor(existing, series.imdbId, series.serverId)) {
            removeBlocks(existing);
            if (existing.nextSibling !== target) target.parentNode.insertBefore(existing, target);
            return;
        }

        removeBlocks();
        const block = createBlock(series);
        target.parentNode.insertBefore(block, target);
        try {
            const [{ preact, HeatmapApp }] = await Promise.all([loadComponent(), app.ensureConfig()]);
            if (block.isConnected) preact.render(preact.h(HeatmapApp, series), block);
        } catch (e) {
            block.remove(); // An empty block would prevent any further attempt
            throw e;
        }
    }

    const failedAt = {};
    const isRetryBlocked = itemId => Date.now() - (failedAt[itemId] || 0) < RETRY_MS;

    let runSeq = 0;
    let targetItemId = '';
    let targetSince = 0;

    /** Waits for the page to be ready. Returns null on timeout, or as soon as the run is superseded. */
    async function waitForTarget(itemId, imdbId, isCurrent) {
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

    async function showOnSeriesPage(itemId, isCurrent) {
        const item = await app.fetchItem(itemId);
        if (!isCurrent()) return;

        const imdbId = item.Type === 'Series' ? app.imdbIdOf(item) : '';
        if (!imdbId) {
            unmount();
            return;
        }
        const serverId = app.serverIdFromUrl();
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
        const itemId = app.itemIdFromUrl();
        if (isRetryBlocked(itemId)) return;
        try {
            await showOnSeriesPage(itemId, () => seq === runSeq && app.itemIdFromUrl() === itemId);
        } catch (e) {
            if (!app.client()) return; // Not signed in yet
            failedAt[itemId] = Date.now();
            warn('Failed to display ratings, will retry', e);
        }
    }

    // --- Watching navigation ---

    let runTimer = null;
    let navigationTimers = [];
    let lastItemId = '';

    function scheduleRun(delayMs) {
        clearTimeout(runTimer);
        runTimer = setTimeout(run, delayMs);
    }

    function clearNavigationRuns() {
        navigationTimers.forEach(clearTimeout);
        navigationTimers = [];
    }

    function onNavigate() {
        app.hidePopover();
        scheduleRun(0);
    }

    /** Jellyfin may re-render the page and drop our block at any time. */
    function remountIfMissing() {
        if (isDetailsPage() && !isMounted(app.itemIdFromUrl())) scheduleRun(REMOUNT_DELAY_MS);
    }

    function watchdog() {
        const itemId = isDetailsPage() ? app.itemIdFromUrl() : '';
        if (!itemId || itemId === lastItemId) {
            remountIfMissing();
            return;
        }
        lastItemId = itemId;
        clearNavigationRuns();
        navigationTimers = NAVIGATION_RUNS_MS.map(delay => setTimeout(run, delay));
    }

    function observePage() {
        let pending = null;
        new MutationObserver(() => {
            if (pending) return;
            pending = setTimeout(() => {
                pending = null;
                remountIfMissing();
            }, OBSERVER_IDLE_MS);
        }).observe(document.body, { childList: true, subtree: true });
    }

    /** Follows links to library items through Jellyfin's router instead of reloading the page. */
    function followInternalLink(e) {
        const link = e.target.closest('a[data-jf-internal-id]');
        if (!link || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        location.hash = app.detailsHash(link.dataset.jfInternalId, app.serverIdFromUrl());
    }

    function dismissPopover(e) {
        if (!app.isInsidePopover(e.target) && !e.target.closest(ROOT_SELECTOR)) app.hidePopover();
    }

    ['hashchange', 'popstate'].forEach(type => window.addEventListener(type, onNavigate, true));
    ['viewshow', 'viewbeforeshow'].forEach(type => document.addEventListener(type, onNavigate, true));
    document.addEventListener('click', dismissPopover, true);
    document.addEventListener('click', followInternalLink, true);
    if (document.body) observePage();
    setInterval(watchdog, WATCHDOG_MS);

    log('Script loaded');
    app.ensureConfig();
    loadPreact().catch(() => { }); // Warm up the cache; mounting reports failures
    scheduleRun(0);
})(window.ImdbHeatmapApp);
