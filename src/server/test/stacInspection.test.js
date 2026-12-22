'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { candidates, schedule } = require('../services/stacInspection');

function collection(rows) {
    return {
        find(query) { this.query = query; return this; },
        project(fields) { this.fields = fields; return this; },
        sort(order) { this.order = order; return this; },
        limit(n) { this.size = n; return this; },
        maxTimeMS() { return this; },
        async toArray() { return rows.slice(0, this.size); }
    };
}

test('a previsão por índice preserva o filtro de inspeção sem reservar pontos', async () => {
    const points = collection([{ _id: 'p' }, { _id: 'q' }, { _id: 'r' }]);
    const filter = { $and: [{ campaign: 'a' }] };
    assert.deepEqual(await candidates(points, filter, 'current'), ['p', 'q']);
    assert.deepEqual(points.query, { ...filter, _id: { $ne: 'current' } });
    assert.deepEqual(points.order, { index: 1 });
    assert.equal(points.size, 2);
});

test('o bloco mantém a ordem, o offset e o número mínimo de inspeções humanas', async () => {
    const points = collection([{ _id: 'b', userName: ['x'] }, { _id: 'c', userName: [] },
        { _id: 'a', userName: ['x'] }]);
    const block = { pointIds: ['current', 'c', 'a', 'b'], currentPointOffset: 0, inspectionRound: 2 };
    assert.deepEqual(await candidates(points, {}, 'current', block), ['a', 'b']);
    assert.equal(block.currentPointOffset, 0);
    assert.deepEqual(points.query._id.$in, ['c', 'a', 'b']);
});

test('a indicação é interna, exclusiva do STAC e não transmite dados do inspetor', async t => {
    const key = 'TILES_STAC_SERVICE_TOKEN';
    const previous = process.env[key];
    t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
    });
    process.env[key] = 'x'.repeat(40);
    const post = t.mock.method(axios, 'post', async () => {});
    const app = { config: { tilesApi: { baseUrl: 'http://tiles.example.org' } } };
    const points = collection([{ _id: 'p' }]);
    const campaign = { _id: 'test', imagerySource: 'stac' };
    await schedule(app, points, campaign, {}, 'current');
    app.config.tilesApi.baseUrl = 'https://tiles.example.org';
    await schedule(app, points, { imagerySource: 'bdc' }, {}, 'current');
    await schedule(app, points, campaign, { userName: 'inspector' }, 'current');
    assert.equal(post.mock.callCount(), 1);
    const [url, payload, config] = post.mock.calls[0].arguments;
    assert.equal(url, 'https://tiles.example.org/api/layers/stac/inspection');
    assert.deepEqual(payload, { campaign_id: 'test', point_ids: ['p'] });
    assert.equal(config.maxRedirects, 0);
});

test('o atalho administrativo preserva a campanha e o ponto sem repassar credenciais', () => {
    const { gridLink } = require('../services/stacInspection');
    const campaign = { _id: 'a&b', imageType: 'sentinel-2', imagerySource: 'stac' };
    const point = { _id: 'p#1', campaign: campaign._id };
    const base = 'https://grid.example.org/app';
    const url = new URL(gridLink(campaign, point, base).mapGridUrl);
    assert.equal(url.pathname, '/app/sentinel');
    assert.deepEqual(Object.fromEntries(url.searchParams), { provider: 'stac', campaign: 'a&b', point: 'p#1' });
    assert.deepEqual(gridLink(campaign, point, 'http://grid.example.org'), {});
    assert.deepEqual(gridLink(campaign, { ...point, campaign: 'other' }, base), {});
    assert.deepEqual(gridLink({ ...campaign, imagerySource: 'bdc' }, point, base), {});
});
