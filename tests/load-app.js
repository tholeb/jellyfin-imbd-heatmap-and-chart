'use strict';

const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

const CONFIGURATION = path.join(__dirname, '../Jellyfin.Plugin.ImdbHeatmap/Configuration');
const MODULES = ['Common/core', 'Common/data', 'Chart/chart'];

// Everything the modules export, as a single script defining `app`
const SCRIPT = esbuild.buildSync({
    stdin: { contents: MODULES.map(file => `export * from './${file}';`).join('\n'), resolveDir: CONFIGURATION },
    bundle: true,
    format: 'iife',
    globalName: 'app',
    write: false
}).outputFiles[0].text;

function createStorage() {
    const values = new Map();
    return {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => { values.set(key, String(value)); }
    };
}

/** Loads a fresh copy of the client modules, with the given `fetch`, Jellyfin `getJSON` and `location`. */
module.exports = function loadApp({ fetch, getJSON = async () => ({}), token = 'token', location = {} } = {}) {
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
        location: { origin: 'http://jellyfin', pathname: '/web/', search: '', hash: '', ...location }
    });
    vm.runInContext(SCRIPT, context);
    return context.app;
};

/** Objects made in another context have foreign prototypes, which deepStrictEqual rejects. */
module.exports.plain = value => JSON.parse(JSON.stringify(value));
