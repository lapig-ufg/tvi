'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { collection, campaign, point, ready } = require('./helpers/bdcFixtures');
const selectionService = require('../services/bdcSelectionService');

async function fixture(t, override = {}) {
    const app = express();
    app.disable('etag');
    app.use(require('body-parser').json());
    app.use((req, res, next) => {
        const role = req.headers['x-test-session'];
        req.session = role === 'admin' ? { admin: { superAdmin: true } } : role ?
            { user: { name: 'reader', type: role === 'supervisor' ? 'supervisor' : 'inspector', campaign: { _id: role === 'other' ? 'other' : 'c' } } } : {};
        next();
    });
    const seed = selectionService.identity(campaign, point, 2020, 'DRY');
    const saved = Object.assign(seed, { state: 'ready', result: ready().result });
    const selections = collection([saved]);
    const calls = [];
    app.repository = { collections: { points: collection([point]), campaign: collection([override.campaign || campaign]), campaignImageSelections: selections } };
    app.config = { tilesApi: { baseUrl: 'https://tiles.example' } };
    app.services = { bdcTilesClient: { async getTile(...args) { calls.push(args); if (override.tileError) throw override.tileError; return Buffer.from('89504e470d0a1a0a0000', 'hex'); }, async getCatalog() { return { collections: [] }; } },
        bdcSelectionService: selectionService.create(selections, { createJob: async () => ready() }) };
    require('../routes/bdcSelections')(app);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = 'http://127.0.0.1:' + server.address().port;
    return { saved, calls, selections, async get(path, session = 'inspector') {
        return fetch(url + path, { headers: session ? { 'x-test-session': session } : {} });
    }, async post(path, body, session = 'inspector') {
        return fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-session': session }, body: JSON.stringify(body) });
    } };
}

test('seleções exigem sessão e associação real entre ponto e campanha', async t => {
    const f = await fixture(t);
    assert.equal((await f.get('/service/points/p/bdc-selections?year=2020&period=DRY', null)).status, 401);
    assert.equal((await f.get('/service/points/p/bdc-selections?year=2020&period=DRY', 'other')).status, 404);
    assert.equal((await f.get('/service/points/p/bdc-selections?year=2020&period=DRY', 'supervisor')).status, 200);
    const pending = await f.get('/service/points/p/bdc-selections?year=2021&period=WET');
    assert.equal(pending.status, 200);
    assert.equal((await pending.json()).state, 'not_started');
    assert.equal((await f.get('/service/points/missing/bdc-selections?year=2021&period=WET')).status, 404);
});

test('histórico conserva coordenadas e URLs relativas mesmo após campanha mudar de fonte', async t => {
    const f = await fixture(t, { campaign: { ...campaign, imagerySource: null } });
    const response = await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.lon, point.lon);
    assert.equal(body.lat, point.lat);
    assert.equal(body.local.tiles.natural, '/service/bdc/tiles/' + f.saved._id + '/local/natural/{z}/{x}/{y}.png');
    assert.equal(JSON.stringify(body).includes('https://'), false);
});

test('proxy autoriza histórico e encaminha exclusivamente aquisição e composição persistidas', async t => {
    const f = await fixture(t);
    const path = '/service/bdc/tiles/' + f.saved._id + '/local/natural/6/1/2.png';
    assert.equal((await f.get(path, null)).status, 401);
    assert.equal((await f.get(path, 'other')).status, 404);
    const image = await f.get(path);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(f.calls, [['landsat-2', 'scene', 'natural', 6, 1, 2]]);
    for (const invalid of [path + '?url=https://evil', path.replace('/local/', '/other/'),
        path.replace('/natural/', '/not-allowed/'), path.replace('/6/1/2.png', '/6/64/2.png'),
        path.replace(f.saved._id, 'invalid'), path.replace('/6/1/2.png', '/5/1/2.png'), path.replace('/6/1/2.png', '/19/1/2.png')]) {
        assert.ok([400, 404].includes((await f.get(invalid)).status));
    }
    assert.equal(f.calls.length, 1);
});


test('proxy mantém indicação de espera sem transformar capacidade ocupada em imagem ausente', async t => {
    const f = await fixture(t, { tileError: { status: 503, message: 'Temporariamente ocupado.', retryAfterSeconds: 2 } });
    const response = await f.get('/service/bdc/tiles/' + f.saved._id + '/local/natural/6/1/2.png');
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '2');
    assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('presenter CBERS preserva slots e separa qualidade local de cobertura da cena', async t => {
    const f = await fixture(t);
    const saved = f.selections.docs.get(f.saved._id);
    saved.params.collection = 'CB4A-WPM-1';
    saved.params.criterion = 'catalog_cloud';
    saved.result.criterion = 'catalog_cloud';
    const row = saved.result.rows[0];
    row.quality_source = 'catalog';
    row.scene_cloud_pct = 12;
    row.cloud_pct = null;
    const response = await f.get('/service/points/p/bdc-selections?selectionId=' + saved._id);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.selectionCriterion, 'catalog_cloud');
    for (const side of ['local', 'global']) {
        assert.equal(body[side].qualitySource, 'catalog');
        assert.equal(body[side].selectionCriterion, side === 'global' ? 'catalog_cloud' : undefined);
        assert.equal(body[side].sceneCloudPercent, 12);
        assert.equal(body[side].cloudPercent, null);
        assert.match(body[side].tiles.natural, new RegExp('/' + side + '/natural/'));
        assert.equal((await f.get('/service/bdc/tiles/' + saved._id + '/' + side + '/natural/6/1/2.png')).status, 200);
    }
    assert.equal(f.calls[0][0], 'CB4A-WPM-1');
    for (const quality of ['date', 'local_cmask']) {
        row.quality_source = quality;
        row.scene_cloud_pct = null;
        const next = await (await f.get('/service/points/p/bdc-selections?selectionId=' + saved._id)).json();
        assert.equal(next.local.qualitySource, quality);
        assert.equal(next.local.sceneCloudPercent, null);
    }
    saved.params.collection = 'CB4-../private';
    assert.equal((await f.get('/service/bdc/tiles/' + saved._id + '/local/natural/6/1/2.png')).status, 404);
});

test('presenter legado não inventa metadados de qualidade', async t => {
    const f = await fixture(t);
    const body = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
    assert.equal(Object.hasOwn(body.local, 'qualitySource'), false);
    assert.equal(Object.hasOwn(body.local, 'sceneCloudPercent'), false);
    assert.equal(Object.hasOwn(body.global, 'qualitySource'), false);
    assert.equal(body.global.selectionCriterion, 'catalog_cloud');
    assert.equal(Object.hasOwn(body, 'selectionCriterion'), false);
    assert.equal(body.local.cloudPercent, 3);
    assert.equal(body.local.unusablePercent, 5);
});

test('presenter aceita somente cobertura de cena numérica finita entre zero e cem', async t => {
    const f = await fixture(t);
    const row = f.selections.docs.get(f.saved._id).result.rows[0];
    for (const [value, expected] of [[0, 0], [100, 100], [-1, null], [101, null], ['12', null], [NaN, null], [Infinity, null]]) {
        row.scene_cloud_pct = value;
        const body = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
        assert.equal(body.local.sceneCloudPercent, expected);
        assert.equal(body.local.cloudPercent, 3);
    }
});


test('presenter expõe criterion do Tiles e mantém compatibilidade com selection_criterion', async t => {
    const f = await fixture(t);
    const result = f.selections.docs.get(f.saved._id).result;
    for (const criterion of ['cloud', 'unusable', 'catalog_cloud']) {
        result.criterion = criterion;
        const body = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
        assert.equal(body.selectionCriterion, criterion);
    }
    delete result.criterion;
    result.selection_criterion = 'cloud';
    const legacy = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
    assert.equal(legacy.selectionCriterion, 'cloud');
    result.criterion = 'catalog_cloud';
    const current = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
    assert.equal(current.selectionCriterion, 'catalog_cloud');
});


test('seleção global por nuvem da cena não herda o critério local da máscara', async t => {
    const f = await fixture(t);
    const result = f.selections.docs.get(f.saved._id).result;
    result.criterion = 'cloud';
    Object.assign(result.rows[0], { quality_source: 'local_cmask', selection_criterion: 'cloud', scene_cloud_pct: 40 });
    result.best_global_id = 'global-scene';
    result.rows.push({ ...result.rows[0], id: 'global-scene', cloud_pct: 20, unusable_pct: 25, scene_cloud_pct: 2 });
    const body = await (await f.get('/service/points/p/bdc-selections?selectionId=' + f.saved._id)).json();
    assert.equal(body.selectionCriterion, 'cloud');
    assert.equal(body.local.itemId, 'scene');
    assert.equal(body.local.qualitySource, 'local_cmask');
    assert.equal(body.local.selectionCriterion, 'cloud');
    assert.equal(body.local.sceneCloudPercent, 40);
    assert.equal(body.global.itemId, 'global-scene');
    assert.equal(body.global.qualitySource, 'local_cmask');
    assert.equal(body.global.selectionCriterion, 'catalog_cloud');
    assert.equal(body.global.sceneCloudPercent, 2);
    assert.equal(body.global.cloudPercent, 20);
    assert.equal(body.global.unusablePercent, 25);
    assert.match(body.global.tiles.natural, /\/global\/natural\//);
});
