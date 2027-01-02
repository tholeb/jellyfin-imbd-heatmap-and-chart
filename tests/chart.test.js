'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const loadApp = require('./load-app');
const { plain } = loadApp;

const season = (num, ...ratings) => ({ num, episodes: ratings.map((rating, i) => ({ ep: i + 1, rating })) });

test('unrated episodes keep their position but are not plotted', () => {
    const { points } = loadApp().buildChartModel([season(1, 8, null, 6), season(2, 9)]);
    assert.deepEqual(plain(points.map(p => [p.x, p.y, p.seasonNum, p.epNum])), [[1, 8, 1, 1], [3, 6, 1, 3], [4, 9, 2, 1]]);
});

test('each season gets a scatter and its trend line, followed by the global trend', () => {
    const { datasets, legend } = loadApp().buildChartModel([season(1, 8, 6, 4), season(2, null), season(3, 9)]);
    assert.deepEqual(plain(datasets.map(d => [d.label, d.type])), [
        ['Season 1 (Avg: 6.00)', 'scatter'], ['Trend S1', 'line'],
        ['Season 3 (Avg: 9.00)', 'scatter'], ['Trend S3', 'line'],
        ['Global Trend', 'line']
    ]);
    assert.deepEqual(plain(datasets[1].data), [{ x: 1, y: 8 }, { x: 3, y: 4 }]);
    assert.deepEqual(plain(legend.map(l => l.datasetIndexes)), [[0, 1], [2, 3], [4]]);
});

test('there is no global trend for a single rated episode', () => {
    const { datasets, legend } = loadApp().buildChartModel([season(1, 8)]);
    assert.equal(datasets.length, 2);
    assert.equal(legend.length, 1);
});

test('specials are named as such', () => {
    const { legend } = loadApp().buildChartModel([season(1, 8), season(0, 6)]);
    assert.deepEqual(plain(legend.map(l => l.label)), ['Season 1 (Avg: 8.00)', 'Specials (Avg: 6.00)', 'Global Trend']);
});
