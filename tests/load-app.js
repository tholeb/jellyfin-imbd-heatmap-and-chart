'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CONFIGURATION = path.join(__dirname, '../Jellyfin.Plugin.ImdbHeatmap/Configuration');
const SCRIPTS = ['Common/core.js', 'Common/data.js', 'Common/popover.js', 'Chart/chart.js'];

function createStorage() {
    const values = new Map();
    return {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => { values.set(key, String(value)); }
    };
}

/** Loads the client scripts the way the browser does, with the given `fetch` and Jellyfin `getJSON`. */
module.exports = function loadApp({ fetch, getJSON = async () => ({}), token = 'token' } = {}) {
    const window = {
        localStorage: createStorage(),
        sessionStorage: createStorage(),
        ApiClient: { getJSON, getUrl: url => url, accessToken: () => token }
    };
    const context = vm.createContext({
        window,
        fetch,
        URLSearchParams,
        console: { log() { }, warn() { } },
        navigator: { language: 'en' },
        location: { origin: 'http://jellyfin', pathname: '/web/', search: '', hash: '' }
    });
    SCRIPTS.forEach(file => vm.runInContext(fs.readFileSync(path.join(CONFIGURATION, file), 'utf8'), context, file));
    return window.ImdbHeatmapApp;
};

/** Objects made in another context have foreign prototypes, which deepStrictEqual rejects. */
module.exports.plain = value => JSON.parse(JSON.stringify(value));
