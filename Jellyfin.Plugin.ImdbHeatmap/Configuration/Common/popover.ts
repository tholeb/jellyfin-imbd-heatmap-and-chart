// The single episode popover shared by the heatmap and the chart.
// It follows the pointer on hover, or stays open ("pinned") until dismissed.

import { api, client, detailsUrl, i18n, imdbTitleUrl } from './core';
import { toRating, type Episode, type JellyfinItem } from './data';

/** The subset of an episode that the popover needs. */
export interface EpisodeDetails {
    seasonNum: number;
    epNum: number;
    name: string;
    rating: number | null;
    airDate: string;
    jfId: string;
    imdbEpId: string;
}

interface PopoverOptions {
    x: number;
    y: number;
    serverId: string;
    pinned?: boolean;
    showAction?: boolean;
}

const POPOVER_ID = 'jf-hover-tooltip';
const POPOVER_WIDTH = 320;
const MOBILE_MAX_WIDTH = 600;

let isPinned = false;
let isMouseOver = false;
let hideTimer: number | undefined;
let showSeq = 0;

export const isMobile = () => window.innerWidth <= MOBILE_MAX_WIDTH;
const findPopover = () => document.getElementById(POPOVER_ID);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
}

function cancelHide() {
    clearTimeout(hideTimer);
}

export function hidePopover() {
    cancelHide();
    showSeq++;
    isPinned = false;
    isMouseOver = false;
    findPopover()?.classList.remove('visible', 'interactive', 'has-actions');
}

/** Hides the popover after a delay, unless it is pinned or the pointer reaches it first. */
export function scheduleHidePopover(delayMs: number) {
    if (isPinned || isMouseOver) return;
    cancelHide();
    hideTimer = window.setTimeout(() => {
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
function placeOnAxis(pointer: number, size: number, viewport: number) {
    const after = pointer + 15;
    return after + size > viewport - 15 ? Math.max(10, pointer - size - 10) : after;
}

function positionPopover(popover: HTMLElement, x: number, y: number) {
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

async function fetchEpisodeItem(id: string): Promise<JellyfinItem | null> {
    const userId = client()?.getCurrentUserId?.();
    if (!id || !userId) return null;
    try {
        return await api<JellyfinItem>('Items/' + encodeURIComponent(id) + '?userId=' + encodeURIComponent(userId));
    } catch {
        return null;
    }
}

function buildCloseButton() {
    const button = el('button', 'jf-tooltip-close', '×');
    button.type = 'button';
    button.setAttribute('aria-label', i18n.Close);
    button.addEventListener('click', e => {
        e.stopPropagation();
        hidePopover();
    });
    return button;
}

function describeMeta(episode: EpisodeDetails, item: Partial<JellyfinItem>): string[] {
    const rating = toRating(item.CommunityRating) || toRating(episode.rating);
    return [
        item.ProductionYear || (episode.airDate && new Date(episode.airDate).getFullYear()),
        rating && '⭐ ' + rating.toFixed(1),
        (item.Genres || []).slice(0, 3).join(', ')
    ].filter(Boolean).map(String);
}

function buildMeta(parts: string[]) {
    const meta = el('div', 'jf-tooltip-meta');
    parts.forEach((part, i) => {
        if (i) meta.appendChild(el('span', 'jf-tooltip-sep', '|'));
        meta.appendChild(document.createTextNode(part));
    });
    return meta;
}

/** Builds the link to the episode in Jellyfin, or on IMDb when it isn't in the library. */
function buildAction(episode: EpisodeDetails, serverId: string) {
    const inLibrary = episode.jfId && serverId;
    if (!inLibrary && !episode.imdbEpId) return null;

    const link = el('a', 'jf-tooltip-btn emby-button button-submit');
    if (inLibrary) {
        link.href = detailsUrl(episode.jfId, serverId);
        link.dataset.jfInternalId = episode.jfId;
        link.textContent = '▶ ' + i18n.ViewEpisode;
    } else {
        link.href = imdbTitleUrl(episode.imdbEpId);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = '↗ ' + i18n.OpenOnImdb;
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
export async function showPopover(
    episode: EpisodeDetails,
    { x, y, serverId, pinned = false, showAction = false }: PopoverOptions
) {
    if (isPinned && !pinned) return;
    cancelHide();
    isPinned = pinned;
    const seq = ++showSeq;

    const item: Partial<JellyfinItem> = await fetchEpisodeItem(episode.jfId) || {};
    if (seq !== showSeq) return;

    // There is no hover on mobile, so the popover always needs an explicit way out
    isPinned = pinned || isMobile();
    const action = showAction ? buildAction(episode, serverId) : null;

    const popover = getPopover();
    popover.textContent = '';
    popover.append(...[
        isPinned && buildCloseButton(),
        el('div', 'jf-tooltip-title', episodeTitle(episode, item.Name)),
        buildMeta(describeMeta(episode, item)),
        el('div', 'jf-tooltip-overview', item.Overview || i18n.NoSynopsis),
        action
    ].filter(node => !!node));

    popover.classList.toggle('interactive', isPinned);
    popover.classList.toggle('has-actions', !!action);
    positionPopover(popover, x, y);
    popover.classList.add('visible');
}

/** How an episode is announced and titled, such as "S1E2 • Name". */
export const episodeTitle = (episode: EpisodeDetails, name = episode.name) =>
    `${i18n.SeasonShort}${episode.seasonNum}${i18n.EpisodeShort}${episode.epNum} • ${name || `${i18n.Episode} ${episode.epNum}`}`;

export const episodeDetails = (episode: Episode, seasonNum: number): EpisodeDetails => ({
    seasonNum,
    epNum: episode.ep,
    name: episode.name,
    rating: episode.rating,
    airDate: episode.airDate,
    jfId: episode.jfId,
    imdbEpId: episode.imdbEpId
});

export function isInsidePopover(node: Node): boolean {
    return !!findPopover()?.contains(node);
}
