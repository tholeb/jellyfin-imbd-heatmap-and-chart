// The single episode popover shared by the heatmap and the chart.
// It follows the pointer on hover, or stays open ("pinned") until dismissed.
window.ImdbHeatmapApp = window.ImdbHeatmapApp || {};

(function (app) {
    'use strict';

    const POPOVER_ID = 'jf-hover-tooltip';
    const POPOVER_WIDTH = 320;
    const MOBILE_MAX_WIDTH = 600;

    let isPinned = false;
    let isMouseOver = false;
    let hideTimer = null;
    let showSeq = 0;

    const isMobile = () => window.innerWidth <= MOBILE_MAX_WIDTH;
    const findPopover = () => document.getElementById(POPOVER_ID);

    function el(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function cancelHide() {
        clearTimeout(hideTimer);
        hideTimer = null;
    }

    function hidePopover() {
        cancelHide();
        showSeq++;
        isPinned = false;
        isMouseOver = false;
        const popover = findPopover();
        if (popover) popover.classList.remove('visible', 'interactive', 'has-actions');
    }

    /** Hides the popover after a delay, unless it is pinned or the pointer reaches it first. */
    function scheduleHidePopover(delayMs) {
        if (isPinned || isMouseOver) return;
        cancelHide();
        hideTimer = setTimeout(() => {
            if (!isPinned && !isMouseOver) hidePopover();
        }, delayMs);
    }

    function getPopover() {
        const existing = findPopover();
        if (existing) return existing;

        const popover = document.createElement('div');
        popover.id = POPOVER_ID;
        popover.addEventListener('mouseenter', () => {
            isMouseOver = true;
            cancelHide();
        });
        popover.addEventListener('mouseleave', () => {
            isMouseOver = false;
            scheduleHidePopover(200);
        });
        document.body.appendChild(popover);
        return popover;
    }

    /** Keeps the popover next to the pointer, flipping it when it would overflow the viewport. */
    function placeOnAxis(pointer, size, viewport) {
        const after = pointer + 15;
        return after + size > viewport - 15 ? Math.max(10, pointer - size - 10) : after;
    }

    function positionPopover(popover, x, y) {
        if (isMobile()) {
            Object.assign(popover.style, { left: '12px', right: '12px', bottom: '16px', top: 'auto', width: 'auto', margin: '0 auto' });
            return;
        }
        Object.assign(popover.style, {
            left: placeOnAxis(x, POPOVER_WIDTH, window.innerWidth) + 'px',
            top: placeOnAxis(y, popover.offsetHeight || 200, window.innerHeight) + 'px',
            right: 'auto',
            bottom: 'auto',
            width: POPOVER_WIDTH + 'px',
            margin: '0'
        });
    }

    async function fetchEpisodeItem(id) {
        const c = app.client();
        const userId = c && typeof c.getCurrentUserId === 'function' ? c.getCurrentUserId() : null;
        if (!id || !userId) return null;
        try {
            return await app.api('Items/' + encodeURIComponent(id) + '?userId=' + encodeURIComponent(userId));
        } catch {
            return null;
        }
    }

    function buildCloseButton() {
        const button = el('button', 'jf-tooltip-close', '×');
        button.type = 'button';
        button.setAttribute('aria-label', 'Close');
        button.addEventListener('click', e => {
            e.stopPropagation();
            hidePopover();
        });
        return button;
    }

    function describeMeta(episode, item) {
        const rating = app.toRating(item.CommunityRating) || app.toRating(episode.rating);
        return [
            item.ProductionYear || (episode.airDate && new Date(episode.airDate).getFullYear()),
            rating && '⭐ ' + rating.toFixed(1),
            (item.Genres || []).slice(0, 3).join(', ')
        ].filter(Boolean);
    }

    function buildMeta(parts) {
        const meta = el('div', 'jf-tooltip-meta');
        parts.forEach((part, i) => {
            if (i) meta.appendChild(el('span', 'jf-tooltip-sep', '|'));
            meta.appendChild(document.createTextNode(part));
        });
        return meta;
    }

    /** Builds the link to the episode in Jellyfin, or on IMDb when it isn't in the library. */
    function buildAction(episode, serverId) {
        const inLibrary = episode.jfId && serverId;
        if (!inLibrary && !episode.imdbEpId) return null;

        const link = el('a', 'jf-tooltip-btn emby-button button-submit');
        if (inLibrary) {
            link.href = app.detailsUrl(episode.jfId, serverId);
            link.dataset.jfInternalId = episode.jfId;
            link.textContent = '▶ ' + app.i18n.ViewEpisode;
        } else {
            link.href = app.imdbTitleUrl(episode.imdbEpId);
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = '↗ ' + app.i18n.OpenOnImdb;
        }
        link.addEventListener('click', hidePopover);

        const actions = el('div', 'jf-tooltip-actions');
        actions.appendChild(link);
        return actions;
    }

    /**
     * Shows the popover for an episode (see episodeDetails) at the given viewport position.
     * A hover request never replaces a pinned popover.
     */
    async function showPopover(episode, { x, y, serverId, pinned = false, showAction = false }) {
        if (isPinned && !pinned) return;
        cancelHide();
        isPinned = pinned;
        const seq = ++showSeq;

        const item = await fetchEpisodeItem(episode.jfId) || {};
        if (seq !== showSeq) return;

        // There is no hover on mobile, so the popover always needs an explicit way out
        isPinned = pinned || isMobile();
        const action = showAction ? buildAction(episode, serverId) : null;
        const title = item.Name || episode.name || 'Episode ' + episode.epNum;

        const popover = getPopover();
        popover.textContent = '';
        [
            isPinned && buildCloseButton(),
            el('div', 'jf-tooltip-title', `S${episode.seasonNum}E${episode.epNum} • ${title}`),
            buildMeta(describeMeta(episode, item)),
            el('div', 'jf-tooltip-overview', item.Overview || app.i18n.NoSynopsis),
            action
        ].filter(Boolean).forEach(node => popover.appendChild(node));

        popover.classList.toggle('interactive', isPinned);
        popover.classList.toggle('has-actions', !!action);
        positionPopover(popover, x, y);
        popover.classList.add('visible');
    }

    /** The subset of an episode that the popover needs. */
    const episodeDetails = (episode, seasonNum) => ({
        seasonNum,
        epNum: episode.ep,
        name: episode.name,
        rating: episode.rating,
        airDate: episode.airDate,
        jfId: episode.jfId,
        imdbEpId: episode.imdbEpId
    });

    function isInsidePopover(node) {
        const popover = findPopover();
        return !!popover && popover.contains(node);
    }

    Object.assign(app, { isMobile, showPopover, hidePopover, scheduleHidePopover, episodeDetails, isInsidePopover });
})(window.ImdbHeatmapApp);
