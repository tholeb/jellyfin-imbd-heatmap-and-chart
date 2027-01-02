// Season / episode rating grid.

import { useRef, useState } from 'preact/hooks';
import { detailsUrl, getInverted, i18n, imdbTitleUrl, seasonName, seasonShortName, setInverted } from '../Common/core';
import type { Episode, Season } from '../Common/data';
import { episodeDetails, episodeTitle, hidePopover, isMobile, scheduleHidePopover, showPopover } from '../Common/popover';

const RATING_COLORS = [
    { min: 9.5, h: 210, s: 90, l: 52, glow: true },
    { min: 9.0, h: 145, s: 72, l: 24 },
    { min: 8.0, h: 122, s: 58, l: 44 },
    { min: 7.0, h: 48, s: 90, l: 53 },
    { min: 6.0, h: 25, s: 88, l: 51 },
    { min: 5.0, h: 0, s: 78, l: 45 },
    { min: 0, h: 275, s: 55, l: 43 }
];

/** CSS custom properties colouring a cell (see .jf-ieg-rating). */
function ratingStyle(rating: number) {
    const { h, s, l, glow } = RATING_COLORS.find(c => rating >= c.min)!;
    const halo = (alpha: string) => `hsla(${h},${s}%,${l + 10}%,${alpha})`;
    return {
        '--rhue': String(h),
        '--rs': s + '%',
        '--rl': l + '%',
        '--ra': '0.92',
        '--rb': Math.min(l + 18, 85) + '%',
        '--rg': glow
            ? `0 0 6px ${halo('.30')},0 0 12px ${halo('.12')},inset 0 1px 0 rgba(255,255,255,.10)`
            : 'inset 0 1px 0 rgba(255,255,255,.06)'
    };
}

function averageRating(episodes: Episode[]) {
    const ratings = episodes.map(e => e.rating).filter(r => r != null);
    return ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
}

function episodeNumbers(seasons: Season[]) {
    const numbers = new Set<number>();
    seasons.forEach(s => s.episodes.forEach(e => numbers.add(e.ep)));
    return [...numbers].sort((a, b) => a - b);
}

const CornerIcon = () => (
    <svg class="jf-ieg-corner-icon" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="color:inherit">
        <path d="M2.5 4.5H11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        <path d="M8.5 2L11 4.5 8.5 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M13.5 11.5H5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        <path d="M7.5 9L5 11.5 7.5 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
);

interface HeatmapGridProps {
    seasons: Season[];
    imdbId: string;
    serverId: string;
    seriesName: string;
}

export function HeatmapGrid({ seasons, imdbId, serverId, seriesName }: HeatmapGridProps) {
    const [inverted, setInvertedState] = useState(getInverted);
    const gridRef = useRef<HTMLDivElement>(null);

    const toggleInverted = () => {
        setInvertedState(!inverted);
        setInverted(!inverted);
    };

    // The highlight is toggled directly on the DOM: re-rendering every cell on hover would be too slow
    const clearAxisHighlight = () => {
        gridRef.current?.querySelectorAll('.jf-ieg-axis-match').forEach(el => el.classList.remove('jf-ieg-axis-match'));
    };

    const highlightAxis = (seasonNum: number, ep: number) => {
        clearAxisHighlight();
        gridRef.current
            ?.querySelectorAll(`[data-jf-axis-season="${seasonNum}"], [data-jf-axis-episode="${ep}"]`)
            .forEach(el => el.classList.add('jf-ieg-axis-match'));
    };

    /** Links to the item in Jellyfin when it is in the library, or to IMDb otherwise. */
    const linkProps = (jfId: string, imdbUrl: string) => jfId && serverId
        ? { href: detailsUrl(jfId, serverId), 'data-jf-internal-id': jfId }
        : { href: imdbUrl, target: '_blank', rel: 'noopener noreferrer' };

    const imdbSeasonUrl = (seasonNum: number) => imdbTitleUrl(imdbId) + 'episodes/?season=' + seasonNum;

    // Headers sit in the sticky left column when they label rows, or in the top row otherwise
    const stickyClass = (isRowHead: boolean) => isRowHead ? ' jf-ieg-sticky-left' : '';
    const episodeHeadClass = (isRowHead: boolean) =>
        'jf-ieg-cell jf-ieg-episode' + (isRowHead ? '' : ' jf-ieg-episode-compact') + stickyClass(isRowHead);

    const renderSeasonHead = (season: Season, isRowHead: boolean) => (
        <a class={'jf-ieg-cell jf-ieg-season emby-button button-link' + stickyClass(isRowHead)}
           title={`${seriesName || i18n.Title} - ${seasonName(season.num)}`}
           data-jf-axis-season={String(season.num)}
           {...linkProps(season.seasonJfId, imdbSeasonUrl(season.num))}>
            {seasonShortName(season.num)}
        </a>
    );

    const renderEpisodeHead = (ep: number, isRowHead: boolean) => (
        <div class={episodeHeadClass(isRowHead)} data-jf-axis-episode={String(ep)}>
            {i18n.EpisodeShort + ep}
        </div>
    );

    const renderAverageHead = (isRowHead: boolean) => (
        <div class={episodeHeadClass(isRowHead) + ' jf-ieg-avg-head'}>{i18n.Average}</div>
    );

    const renderCell = (season: Season, ep: number) => {
        const episode = season.episodes.find(e => e.ep === ep);
        if (!episode) return <div class="jf-ieg-cell jf-ieg-ghost" aria-hidden="true"></div>;

        const { rating } = episode;
        const details = episodeDetails(episode, season.num);
        const showEpisode = (e: MouseEvent, pinned: boolean) =>
            showPopover(details, { x: e.clientX, y: e.clientY, serverId, pinned });

        return (
            <a class={'jf-ieg-cell emby-button button-link ' + (rating != null ? 'jf-ieg-rating' : 'jf-ieg-empty')}
               style={rating != null ? ratingStyle(rating) : undefined}
               aria-label={`${episodeTitle(details)}: ${rating != null ? rating.toFixed(1) : '-'}`}
               {...linkProps(episode.jfId, episode.imdbEpId ? imdbTitleUrl(episode.imdbEpId) : imdbSeasonUrl(season.num))}
               onMouseEnter={e => {
                   if (rating != null) highlightAxis(season.num, ep);
                   showEpisode(e, false);
               }}
               onMouseLeave={() => {
                   scheduleHidePopover(300);
                   clearAxisHighlight();
               }}
               onFocus={e => {
                   highlightAxis(season.num, ep);
                   // Clicking focuses the cell too, but the pointer already takes care of the popover
                   if (!e.currentTarget.matches(':focus-visible')) return;
                   const { right: x, bottom: y } = e.currentTarget.getBoundingClientRect();
                   showPopover(details, { x, y, serverId });
               }}
               onBlur={() => {
                   scheduleHidePopover(300);
                   clearAxisHighlight();
               }}
               onClick={e => {
                   if (isMobile() || !episode.jfId) showEpisode(e, true);
                   else hidePopover();
               }}>
                {rating != null ? rating.toFixed(1) : '-'}
            </a>
        );
    };

    const renderAverageCell = (season: Season) => {
        const average = averageRating(season.episodes);
        if (average == null) return <div class="jf-ieg-cell jf-ieg-empty jf-ieg-avg">-</div>;
        return (
            <div class="jf-ieg-cell jf-ieg-rating jf-ieg-avg"
                 style={ratingStyle(average)}
                 title={`${seasonName(season.num)} - ${i18n.Average}: ${average.toFixed(2)}`}>
                {average.toFixed(1)}
            </div>
        );
    };

    const episodes = episodeNumbers(seasons);

    const renderSeasonsAsColumns = () => (
        <>
            {seasons.map(s => renderSeasonHead(s, false))}
            {episodes.map(ep => (
                <>
                    {renderEpisodeHead(ep, true)}
                    {seasons.map(s => renderCell(s, ep))}
                </>
            ))}
            {renderAverageHead(true)}
            {seasons.map(renderAverageCell)}
        </>
    );

    const renderSeasonsAsRows = () => (
        <>
            {episodes.map(ep => renderEpisodeHead(ep, false))}
            {renderAverageHead(false)}
            {seasons.map(s => (
                <>
                    {renderSeasonHead(s, true)}
                    {episodes.map(ep => renderCell(s, ep))}
                    {renderAverageCell(s)}
                </>
            ))}
        </>
    );

    const gridTemplateColumns = inverted
        ? `var(--c1) repeat(${episodes.length + 1}, var(--c1))`
        : `var(--c2) repeat(${seasons.length}, var(--c1))`;

    return (
        <div class="jf-ieg-scroll">
            <div ref={gridRef} class="jf-ieg-grid" style={{ gridTemplateColumns }}>
                <button type="button"
                        class={'jf-ieg-cell jf-ieg-corner jf-ieg-corner-btn ' + (inverted ? 'jf-ieg-corner-compact' : 'jf-ieg-corner-wide')}
                        aria-label={i18n.InvertAxes}
                        onClick={toggleInverted}>
                    <CornerIcon />
                </button>
                {inverted ? renderSeasonsAsRows() : renderSeasonsAsColumns()}
            </div>
        </div>
    );
}
