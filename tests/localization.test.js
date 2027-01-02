'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.join(__dirname, '../Jellyfin.Plugin.ImdbHeatmap');
const LOCALIZATION = path.join(PLUGIN, 'Localization');
const readLanguage = file => JSON.parse(fs.readFileSync(path.join(LOCALIZATION, file), 'utf8'));
const english = readLanguage('en.json');

for (const file of fs.readdirSync(LOCALIZATION)) {
    test(`${file} translates every text`, () => {
        const translations = readLanguage(file);
        assert.match(file, /^[a-z]{2,3}\.json$/, 'regions are ignored, so files are named after the language alone');
        assert.deepEqual(Object.keys(translations).sort(), Object.keys(english).sort());
        assert.deepEqual(Object.keys(translations).filter(key => !translations[key].trim()), []);
    });
}

test('the settings page shows the English texts until it is translated', () => {
    const html = fs.readFileSync(path.join(PLUGIN, 'Configuration/configPage.html'), 'utf8');
    const texts = [...html.matchAll(/data-i18n="(\w+)"[^>]*>([^<]*)</g)];
    assert.equal(texts.length, html.split('data-i18n="').length - 1);
    texts.forEach(([, key, text]) => assert.equal(text.replaceAll('&gt;', '>').replaceAll('&amp;', '&'), english[key], key));
    const used = new Set(texts.map(([, key]) => key));
    assert.deepEqual(Object.keys(english).filter(key => key.startsWith('Config') && !used.has(key)), []);
});
