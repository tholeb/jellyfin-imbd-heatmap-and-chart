// Cumulative rating chart with season and series trend lines.
window.ImdbHeatmapApp = window.ImdbHeatmapApp || {};

(function (app) {
    'use strict';

    const CHART_JS_URL = 'https://cdn.jsdelivr.net/npm/chart.js@4.6.4';
    const GLOBAL_TREND_COLOR = 'rgba(255, 255, 255, 0.8)';
    const POINT_SHAPES = ['circle', 'triangle', 'rect', 'rectRot', 'star', 'cross'];
    const STAR_POINTS = [[0, -5], [1.5, -1.5], [5, -1.5], [2, 1], [3, 5], [0, 3], [-3, 5], [-2, 1], [-5, -1.5], [-1.5, -1.5]];

    const loadChartJs = app.once(() => new Promise((resolve, reject) => {
        if (window.Chart) {
            resolve();
            return;
        }
        const script = document.createElement('script');
        script.src = CHART_JS_URL;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Chart.js failed to load'));
        document.head.appendChild(script);
    }));

    // --- Chart data ---

    /** Endpoints of the least-squares line through the points, which must be sorted by x. */
    function trendLine(points) {
        const n = points.length;
        if (n < 2) return points;
        let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        points.forEach(({ x, y }) => {
            sumX += x;
            sumY += y;
            sumXY += x * y;
            sumXX += x * x;
        });
        const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        const intercept = (sumY - slope * sumX) / n;
        return [points[0], points[n - 1]].map(({ x }) => ({ x, y: slope * x + intercept }));
    }

    const lineDataset = (label, points, color, style) => Object.assign({
        label,
        data: trendLine(points),
        type: 'line',
        borderColor: color,
        pointRadius: 0,
        fill: false
    }, style);

    /**
     * Builds everything the chart displays from the merged seasons:
     * - points: every rated episode, x being its position in the whole series;
     * - datasets: the Chart.js datasets;
     * - legend: one entry per season plus the global trend, each controlling one or more datasets.
     */
    function buildChartModel(seasons) {
        const { i18n } = app;
        const points = [], datasets = [], legend = [];
        let position = 0;

        seasons.forEach((season, i) => {
            const seasonPoints = [];
            season.episodes.forEach(episode => {
                position++;
                if (episode.rating == null) return;
                seasonPoints.push(Object.assign({ x: position, y: episode.rating }, app.episodeDetails(episode, season.num)));
            });
            if (!seasonPoints.length) return;
            points.push(...seasonPoints);

            const color = `hsl(${(i * 137.5) % 360}, 70%, 65%)`;
            const shape = POINT_SHAPES[i % POINT_SHAPES.length];
            const average = seasonPoints.reduce((sum, p) => sum + p.y, 0) / seasonPoints.length;
            const label = `${i18n.Season} ${season.num} (${i18n.Average}: ${average.toFixed(2)})`;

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
    function episodeAt(elements, chart) {
        if (!elements.length) return null;
        const point = chart.data.datasets[elements[0].datasetIndex].data[elements[0].index];
        return point && point.seasonNum ? point : null;
    }

    function chartOptions(points, serverId) {
        const showPopover = (episode, event, pinned) => app.showPopover(
            episode,
            { x: event.native.clientX, y: event.native.clientY, serverId, pinned, showAction: true }
        );
        const axisTitle = text => ({ display: true, text, color: '#fff' });
        const ticks = { color: '#bbb' };

        return {
            responsive: true,
            maintainAspectRatio: false,
            onHover: (event, elements, chart) => {
                chart.canvas.style.cursor = elements.length ? 'pointer' : 'default';
                const episode = episodeAt(elements, chart);
                if (episode) showPopover(episode, event, false);
                else app.scheduleHidePopover(400);
            },
            onClick: (event, elements, chart) => {
                const episode = episodeAt(elements, chart);
                if (episode) showPopover(episode, event, true);
                else if (!elements.length) app.hidePopover();
            },
            plugins: {
                legend: { display: false },
                tooltip: { enabled: false }
            },
            scales: {
                x: { type: 'linear', title: axisTitle(app.i18n.EpisodeCumulative), ticks },
                y: {
                    title: axisTitle(app.i18n.ImdbRating),
                    ticks,
                    min: Math.max(0, Math.min(10, ...points.map(p => p.y)) - 1),
                    max: 10
                }
            }
        };
    }

    // --- Legend icons ---

    function drawLine(ctx, width, dash) {
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(0, 10);
        ctx.lineTo(40, 10);
        ctx.stroke();
    }

    function fillPolygon(ctx, points) {
        ctx.beginPath();
        points.forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.closePath();
        ctx.fill();
    }

    // Each shape is drawn around the origin
    const DRAW_SHAPE = {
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
    function drawLegendIcon(canvas, { shape, color }) {
        const ctx = canvas.getContext('2d');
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

    app.createRatingChart = function ({ html, useEffect, useMemo, useRef, useState }) {
        function LegendButton({ entry, active, onToggle }) {
            const iconRef = useRef(null);
            useEffect(() => drawLegendIcon(iconRef.current, entry), []);

            return html`
                <button type="button" class=${'jf-ieg-legend-btn' + (active ? '' : ' inactive')} onClick=${onToggle}>
                    <canvas ref=${iconRef} width="40" height="20" class="jf-ieg-legend-icon"></canvas>
                    <span>${entry.label}</span>
                </button>
            `;
        }

        return function RatingChart({ seasons, serverId }) {
            const canvasRef = useRef(null);
            const chartRef = useRef(null);
            const [hiddenLabels, setHiddenLabels] = useState([]);
            const { points, datasets, legend } = useMemo(() => buildChartModel(seasons), [seasons]);

            useEffect(() => {
                let isMounted = true;
                loadChartJs().then(() => {
                    if (!isMounted) return;
                    chartRef.current = new window.Chart(canvasRef.current, {
                        data: { datasets },
                        options: chartOptions(points, serverId)
                    });
                }).catch(e => app.warn('Failed to display the chart', e));

                return () => {
                    isMounted = false;
                    if (chartRef.current) chartRef.current.destroy();
                    chartRef.current = null;
                };
            }, [seasons, serverId]);

            const toggle = ({ label, datasetIndexes }) => {
                const chart = chartRef.current;
                if (!chart) return;
                const wasHidden = hiddenLabels.includes(label);
                datasetIndexes.forEach(i => chart.setDatasetVisibility(i, wasHidden));
                chart.update();
                setHiddenLabels(wasHidden ? hiddenLabels.filter(l => l !== label) : hiddenLabels.concat(label));
            };

            return html`
                <div class="jf-ieg-chart-container">
                    <div class="jf-ieg-chart-legend">
                        ${legend.map(entry => html`
                            <${LegendButton} entry=${entry} active=${!hiddenLabels.includes(entry.label)} onToggle=${() => toggle(entry)} />
                        `)}
                    </div>
                    <div class="jf-ieg-chart-scroll">
                        <div class="jf-ieg-chart-inner" style=${{ minWidth: Math.max(700, points.length * 18) + 'px' }}>
                            <canvas ref=${canvasRef}></canvas>
                        </div>
                    </div>
                </div>
            `;
        };
    };

    app.buildChartModel = buildChartModel;
})(window.ImdbHeatmapApp);
