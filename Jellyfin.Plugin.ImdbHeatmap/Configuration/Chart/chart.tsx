// Cumulative rating chart with season and series trend lines.

import type { ActiveElement, Chart, ChartDataset, ChartDatasetCustomTypesPerDataset, ChartEvent, ChartOptions } from 'chart.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { i18n, once, seasonName, warn } from '../Common/core';
import type { Season } from '../Common/data';
import { episodeDetails, hidePopover, scheduleHidePopover, showPopover, type EpisodeDetails } from '../Common/popover';

declare global {
    interface Window {
        Chart?: typeof Chart;
    }
}

interface Point {
    x: number;
    y: number;
}

type EpisodePoint = Point & EpisodeDetails;
type Shape = typeof POINT_SHAPES[number];
type Dataset = ChartDatasetCustomTypesPerDataset<'line' | 'scatter', Point[]>;

interface LegendEntry {
    label: string;
    color: string;
    shape: Shape | null;
    datasetIndexes: number[];
}

// Chart.js is large, so it is only loaded when a chart is opened. Keep in sync with package.json, which provides its types
const CHART_JS_URL = 'https://cdn.jsdelivr.net/npm/chart.js@4.6.4';
const GLOBAL_TREND_COLOR = 'rgba(255, 255, 255, 0.8)';
const POINT_SHAPES = ['circle', 'triangle', 'rect', 'rectRot', 'star', 'cross'] as const;
const STAR_POINTS: [number, number][] = [[0, -5], [1.5, -1.5], [5, -1.5], [2, 1], [3, 5], [0, 3], [-3, 5], [-2, 1], [-5, -1.5], [-1.5, -1.5]];

const loadChartJs = once(() => new Promise<typeof Chart>((resolve, reject) => {
    if (window.Chart) {
        resolve(window.Chart);
        return;
    }
    const script = document.createElement('script');
    script.src = CHART_JS_URL;
    script.onload = () => window.Chart ? resolve(window.Chart) : reject(new Error('Chart.js is missing'));
    script.onerror = () => reject(new Error('Chart.js failed to load'));
    document.head.appendChild(script);
}));

// --- Chart data ---

/** Endpoints of the least-squares line through the points, which must be sorted by x. */
function trendLine(points: Point[]): Point[] {
    const n = points.length;
    const first = points[0], last = points[n - 1];
    if (!first || !last || n < 2) return points;
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    points.forEach(({ x, y }) => {
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumXX += x * x;
    });
    const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;
    return [first, last].map(({ x }) => ({ x, y: slope * x + intercept }));
}

const lineDataset = (label: string, points: Point[], color: string, style: Partial<ChartDataset<'line', Point[]>>): Dataset => ({
    label,
    data: trendLine(points),
    type: 'line',
    borderColor: color,
    pointRadius: 0,
    fill: false,
    ...style
});

/**
 * Builds everything the chart displays from the merged seasons:
 * - points: every rated episode, x being its position in the whole series;
 * - datasets: the Chart.js datasets;
 * - legend: one entry per season plus the global trend, each controlling one or more datasets.
 */
export function buildChartModel(seasons: Season[]) {
    const points: EpisodePoint[] = [];
    const datasets: Dataset[] = [];
    const legend: LegendEntry[] = [];
    let position = 0;

    seasons.forEach((season, i) => {
        const seasonPoints: EpisodePoint[] = [];
        season.episodes.forEach(episode => {
            position++;
            if (episode.rating == null) return;
            seasonPoints.push({ x: position, y: episode.rating, ...episodeDetails(episode, season.num) });
        });
        if (!seasonPoints.length) return;
        points.push(...seasonPoints);

        const color = `hsl(${(i * 137.5) % 360}, 70%, 65%)`;
        const shape = POINT_SHAPES[i % POINT_SHAPES.length]!;
        const average = seasonPoints.reduce((sum, p) => sum + p.y, 0) / seasonPoints.length;
        const label = `${seasonName(season.num)} (${i18n.Average}: ${average.toFixed(2)})`;

        legend.push({ label, color, shape, datasetIndexes: [datasets.length, datasets.length + 1] });
        datasets.push(
            {
                label,
                data: seasonPoints,
                type: 'scatter',
                backgroundColor: color,
                borderColor: color,
                pointStyle: shape,
                pointRadius: 5,
                pointHoverRadius: 8
            },
            lineDataset(`${i18n.Trend} S${season.num}`, seasonPoints, color, { borderDash: [5, 5], borderWidth: 2 })
        );
    });

    if (points.length > 1) {
        legend.push({ label: i18n.GlobalTrend, color: GLOBAL_TREND_COLOR, shape: null, datasetIndexes: [datasets.length] });
        datasets.push(lineDataset(i18n.GlobalTrend, points, GLOBAL_TREND_COLOR, { borderWidth: 4 }));
    }

    return { points, datasets, legend };
}

// --- Chart.js options ---

/** The episode under the pointer, or null. Trend line points carry no episode. */
function episodeAt([element]: ActiveElement[], chart: Chart): EpisodeDetails | null {
    if (!element) return null;
    const point = chart.data.datasets[element.datasetIndex]?.data[element.index];
    return point && typeof point === 'object' && 'seasonNum' in point ? point as EpisodePoint : null;
}

function chartOptions(points: EpisodePoint[], serverId: string): ChartOptions {
    const showEpisode = (episode: EpisodeDetails, event: ChartEvent, pinned: boolean) => {
        const { clientX: x, clientY: y } = event.native as MouseEvent;
        showPopover(episode, { x, y, serverId, pinned, showAction: true });
    };
    const axisTitle = (text: string) => ({ display: true, text, color: '#fff' });
    const ticks = { color: '#bbb' };

    return {
        responsive: true,
        maintainAspectRatio: false,
        onHover: (event, elements, chart) => {
            chart.canvas.style.cursor = elements.length ? 'pointer' : 'default';
            const episode = episodeAt(elements, chart);
            if (episode) showEpisode(episode, event, false);
            else scheduleHidePopover(400);
        },
        onClick: (event, elements, chart) => {
            const episode = episodeAt(elements, chart);
            if (episode) showEpisode(episode, event, true);
            else if (!elements.length) hidePopover();
        },
        plugins: {
            legend: { display: false },
            tooltip: { enabled: false }
        },
        scales: {
            x: { type: 'linear', title: axisTitle(i18n.EpisodeCumulative), ticks },
            y: {
                title: axisTitle(i18n.ImdbRating),
                ticks,
                min: Math.max(0, Math.min(10, ...points.map(p => p.y)) - 1),
                max: 10
            }
        }
    };
}

// --- Legend icons ---

function drawLine(ctx: CanvasRenderingContext2D, width: number, dash: number[]) {
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.lineTo(40, 10);
    ctx.stroke();
}

function fillPolygon(ctx: CanvasRenderingContext2D, points: [number, number][]) {
    ctx.beginPath();
    points.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath();
    ctx.fill();
}

// Each shape is drawn around the origin
const DRAW_SHAPE: Record<Shape, (ctx: CanvasRenderingContext2D) => void> = {
    circle: ctx => {
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
    },
    triangle: ctx => fillPolygon(ctx, [[0, -5], [-4.5, 4.5], [4.5, 4.5]]),
    rect: ctx => ctx.fillRect(-4, -4, 8, 8),
    rectRot: ctx => {
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-4, -4, 8, 8);
    },
    star: ctx => fillPolygon(ctx, STAR_POINTS),
    cross: ctx => {
        ctx.fillRect(-4, -1, 8, 2);
        ctx.fillRect(-1, -4, 2, 8);
    }
};

/** Seasons get a dashed line with their point shape; the global trend (no shape) gets a thick line. */
function drawLegendIcon(canvas: HTMLCanvasElement, { shape, color }: LegendEntry) {
    const ctx = canvas.getContext('2d')!;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (!shape) {
        drawLine(ctx, 4, []);
        return;
    }
    drawLine(ctx, 2, [4, 4]);
    ctx.translate(20, 10);
    DRAW_SHAPE[shape](ctx);
}

function LegendButton({ entry, active, onToggle }: { entry: LegendEntry; active: boolean; onToggle: () => void }) {
    const iconRef = useRef<HTMLCanvasElement>(null);
    useEffect(() => drawLegendIcon(iconRef.current!, entry), []);

    return (
        <button type="button" class={'jf-ieg-legend-btn' + (active ? '' : ' inactive')} aria-pressed={active} onClick={onToggle}>
            <canvas ref={iconRef} width="40" height="20" class="jf-ieg-legend-icon" aria-hidden="true"></canvas>
            <span>{entry.label}</span>
        </button>
    );
}

export function RatingChart({ seasons, serverId }: { seasons: Season[]; serverId: string }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const chartRef = useRef<Chart | null>(null);
    const [hiddenLabels, setHiddenLabels] = useState<string[]>([]);
    const { points, datasets, legend } = useMemo(() => buildChartModel(seasons), [seasons]);

    useEffect(() => {
        let isMounted = true;
        loadChartJs().then(ChartJs => {
            if (!isMounted) return;
            chartRef.current = new ChartJs(canvasRef.current!, {
                data: { datasets },
                options: chartOptions(points, serverId)
            });
        }).catch(e => warn('Failed to display the chart', e));

        return () => {
            isMounted = false;
            chartRef.current?.destroy();
            chartRef.current = null;
        };
    }, [seasons, serverId]);

    const toggle = ({ label, datasetIndexes }: LegendEntry) => {
        const chart = chartRef.current;
        if (!chart) return;
        const wasHidden = hiddenLabels.includes(label);
        datasetIndexes.forEach(i => chart.setDatasetVisibility(i, wasHidden));
        chart.update();
        setHiddenLabels(wasHidden ? hiddenLabels.filter(l => l !== label) : hiddenLabels.concat(label));
    };

    return (
        <div class="jf-ieg-chart-container">
            <div class="jf-ieg-chart-legend">
                {legend.map(entry => (
                    <LegendButton entry={entry} active={!hiddenLabels.includes(entry.label)} onToggle={() => toggle(entry)} />
                ))}
            </div>
            <div class="jf-ieg-chart-scroll">
                <div class="jf-ieg-chart-inner" style={{ minWidth: Math.max(700, points.length * 18) + 'px' }}>
                    <canvas ref={canvasRef} role="img" aria-label={i18n.Chart}></canvas>
                </div>
            </div>
        </div>
    );
}
