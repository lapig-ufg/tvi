'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { abrirModal, promessa } = require('./helpers/campaignFormModal');
const client = path.join(__dirname, '../../client');
const entry = (id, selectionStrategies = ['catalog_cloud']) => ({ id, title: 'CBERS câmera', selectionStrategies, profiles: [{ id: 'rgb' }] });
const catalog = { collections: [entry('CB4A-WPM-1'), entry('CB4-MUX-1', ['local_cloud']),
    { id: 'landsat-2', profiles: [{ id: 'natural' }] }, { id: 'S2_L2A-1', profiles: [{ id: 'rgb' }] }] };
function campaign() {
    return { imageType: 'cbers', imagerySource: 'bdc', useDynamicMaps: true,
        initialYear: 2020, finalYear: 2021, bdcConfig: { schemaVersion: 1, collection: 'CB4A-WPM-1',
            selectionStrategy: 'catalog_cloud', bufferRadiusM: 1000, periodPolicy: 'tvi-seasonal-v1',
            selectionRevision: 1, profiles: ['rgb'], defaultProfile: 'rgb' } };
}
function open(value = campaign(), data = catalog) {
    return abrirModal(value, false, { '/api/bdc/catalog': { data } }).$scope;
}
test('CBERS exige coleção segura, capacidades explícitas e composições disponíveis', () => {
    const scope = open();
    assert.equal(scope.bdcValidationError(), null);
    for (const id of ['CB2-CCD-1', 'CB2B-CCD-1', 'CB4-MUX-1', 'CB4A-WPM-1', 'CBERS-MUX-1', 'CBERS4-MUX-1']) {
        const value = campaign(); value.bdcConfig.collection = id;
        assert.equal(open(value, { collections: [entry(id)] }).bdcValidationError(), null);
    }
    const entries = [entry('CB4A-WPM-1'), entry('CB99-INVALID'), entry('CB4A-../../bad'), entry('CB4A-WPM-1\n'),
        entry('CB4-NO-PROFILE'), entry('CB4-NO-CAPABILITY')];
    entries[4].profiles = []; delete entries[5].selectionStrategies;
    assert.deepEqual(Array.from(open(campaign(), { collections: entries }).bdcCollectionOptions(), e => e.id), ['CB4A-WPM-1']);
});
test('troca de coleção redefine composição e restringe estratégia sem alterar seleção na recarga', () => {
    const scope = open();
    scope.campaign.bdcConfig.collection = 'CB4-MUX-1';
    scope.onBdcCollectionChange();
    assert.equal(scope.campaign.bdcConfig.selectionStrategy, 'local_cloud');
    assert.equal(scope.campaign.bdcConfig.profiles.length, 0);
    assert.equal(scope.campaign.bdcConfig.defaultProfile, null);
    scope.loadBdcCatalog();
    assert.equal(scope.campaign.bdcConfig.profiles.length, 0);
    scope.toggleBdcProfile({ id: 'rgb' });
    assert.equal(scope.bdcValidationError(), null);
    const value = campaign();
    delete value.bdcConfig.selectionRevision;
    value.bdcConfig.profiles = []; value.bdcConfig.defaultProfile = null;
    assert.equal(open(value).campaign.bdcConfig.profiles.length, 0);
});
test('catálogo pendente ou indisponível bloqueia e seleção válida recupera formulário', () => {
    const pending = promessa(undefined, undefined, true);
    const scope = abrirModal(campaign(), false, { '/api/bdc/catalog': () => pending }).$scope;
    assert.ok(scope.bdcValidationError());
    pending.resolver({ data: { collections: [] } });
    assert.ok(scope.bdcValidationError());
    scope.loadBdcCatalog();
    pending.resolver({ data: catalog });
    assert.equal(scope.bdcValidationError(), null);
    scope.campaign.bdcConfig.collection = 'missing';
    scope.onBdcCollectionChange();
    assert.ok(scope.bdcValidationError());
    scope.campaign.bdcConfig.collection = 'CB4A-WPM-1';
    scope.onBdcCollectionChange(); scope.toggleBdcProfile({ id: 'rgb' });
    assert.equal(scope.bdcValidationError(), null);
});
test('troca para fonte legada usa Landsat e informa incompatibilidade CBERS', () => {
    const scope = open();
    scope.bdc.source = 'legacy'; scope.onImagerySourceChange();
    assert.equal(scope.campaign.imageType, 'landsat');
    assert.equal(scope.bdc.sourceNotice, 'BDC.CBERS_LEGACY_NOTICE');
});
test('troca de sensor mantém composição vazia até seleção explícita, inclusive após recarga', () => {
    const scope = open();
    scope.campaign.imageType = 'sentinel-2'; scope.onImageTypeChange();
    assert.equal(scope.campaign.bdcConfig.collection, 'S2_L2A-1');
    assert.equal(scope.campaign.bdcConfig.selectionStrategy, 'local_cloud');
    scope.loadBdcCatalog();
    assert.equal(scope.campaign.bdcConfig.profiles.length, 0);
    scope.toggleBdcProfile({ id: 'rgb' }); assert.equal(scope.bdcValidationError(), null);
});
function offline(value) {
    let definition;
    vm.runInNewContext(fs.readFileSync(path.join(client, 'others/campaign-offline-cache.js'), 'utf8'), {
        Application: { directive(name, factory) { definition = factory(); } }
    });
    const scope = { campaign: value, $on() {} };
    const pending = new Promise(() => {});
    definition.controller(scope, { get: () => pending }, () => {}, { defer: () => ({ promise: pending }) }, {}, {});
    return scope.offlineSupported();
}
test('cache offline aceita CBERS BDC com nuvens do catálogo ou CMASK e recusa fonte legada', () => {
    const value = campaign();
    assert.equal(offline(value), true);
    value.bdcConfig.selectionStrategy = 'local_cloud'; assert.equal(offline(value), true);
    value.bdcConfig.selectionStrategy = 'local_unusable'; assert.equal(offline(value), false);
    value.bdcConfig.selectionStrategy = 'catalog_cloud';
    value.imagerySource = null; assert.equal(offline(value), false);
    value.imagerySource = 'bdc'; value.bdcConfig.collection = 'CB4-../bad'; assert.equal(offline(value), false);
    value.imageType = 'landsat'; value.bdcConfig.collection = 'landsat-2'; assert.equal(offline(value), false);
    value.bdcConfig.selectionStrategy = 'local_unusable'; assert.equal(offline(value), true);
});
function mosaic(value) {
    let controller;
    vm.runInNewContext(fs.readFileSync(path.join(client, 'controllers/mosaic-dialog.js'), 'utf8'), {
        Application: { controller(name, fn) { controller = fn; } }
    });
    const scope = { $on() {}, $watch() {} };
    controller(scope, {}, [], { year: 2020 }, { _id: 'p', lat: 0, lon: 0 }, value, [], 'DRY',
        { has: name => name === 'bdcImageBrowserService', get: () => ({ create: () => ({ state: {} }) }) }, () => {}, { translate: key => key });
    return scope;
}
test('mosaico disponibiliza busca para CBERS seguro apenas na fonte BDC', () => {
    assert.equal(mosaic(campaign()).bdcAvailable, true);
    const value = campaign(); value.imagerySource = null;
    assert.equal(mosaic(value).bdcAvailable, false);
    value.imagerySource = 'bdc'; value.bdcConfig.collection = 'CB4-../bad';
    assert.equal(mosaic(value).bdcAvailable, false);
});
function grid(selection, side = 'local') {
    let definition;
    const watches = [];
    const scope = { point: { _id: 'p' }, config: {}, selection, side, $on() {}, $watchGroup(keys, callback) { watches.push(callback); } };
    vm.runInNewContext(fs.readFileSync(path.join(client, 'directives/bdcMap.js'), 'utf8'), {
        angular: { module: () => ({ directive(name, factory) {
            definition = factory({}, () => {}, { tileUrl: () => null }, {}, {}, {});
        } }) }
    });
    definition.link(scope, [{}]); watches[0]();
    return { scope, template: definition.template };
}
test('grade identifica qualidade por cena, separa nuvens da cena e mantém aviso de data sem percentual', () => {
    const data = { state: 'ready', selectionCriterion: 'catalog_cloud',
        local: { qualitySource: 'date', cloudPercent: null, sceneCloudPercent: null },
        global: { qualitySource: 'catalog', cloudPercent: 3, sceneCloudPercent: 75 } };
    const local = grid(data);
    assert.equal(local.scope.qualitySource, 'date');
    assert.equal(local.scope.qualityLabel, 'BDC.QUALITY_DATE');
    const global = grid(data, 'global');
    assert.equal(global.scope.qualitySource, 'catalog');
    assert.equal(global.scope.image.sceneCloudPercent, 75);
    assert.match(local.template, /ng-if="qualitySource === 'date'"/);
    assert.match(local.template, /image.sceneCloudPercent \| number:1/);
    assert.match(local.template, /qualitySource !== 'catalog' && qualitySource !== 'date' && image.cloudPercent != null/);
    data.local = { selectionCriterion: 'local_cloud', qualitySource: 'local_cmask', cloudPercent: 4 };
    assert.equal(grid(data).scope.qualityLabel, 'BDC.QUALITY_CMASK');
    data.local = { selectionCriterion: 'date', cloudPercent: null };
    assert.equal(grid(data).scope.qualitySource, 'date');
    data.local = {};
    assert.equal(grid(data).scope.qualitySource, 'catalog');
});
test('CMASK oferece critérios local e catálogo; recarga não normaliza estratégia salva', () => {
    const data = { collections: [entry('CB4A-WPM-1', ['local_cloud', 'catalog_cloud'])] };
    const scope = open(campaign(), data);
    assert.deepEqual(Array.from(scope.bdcStrategies()), ['local_cloud', 'catalog_cloud']);
    scope.campaign.bdcConfig.selectionStrategy = 'local_cloud';
    assert.equal(scope.bdcValidationError(), null);
    scope.loadBdcCatalog(); assert.equal(scope.campaign.bdcConfig.selectionStrategy, 'local_cloud');
    scope.campaign.bdcConfig.selectionStrategy = 'local_unusable';
    scope.loadBdcCatalog();
    assert.equal(scope.campaign.bdcConfig.selectionStrategy, 'local_unusable');
    assert.ok(scope.bdcValidationError());
});
test('erro de transporte recupera após recarga sem substituir configuração salva', () => {
    let fail = true;
    const value = campaign(); const original = structuredClone(value.bdcConfig);
    const scope = abrirModal(value, false, { '/api/bdc/catalog': () => fail
        ? promessa(undefined, new Error('indisponível')) : promessa({ data: catalog }) }).$scope;
    assert.ok(scope.bdcValidationError());
    fail = false; scope.loadBdcCatalog();
    assert.equal(scope.bdcValidationError(), null);
    assert.deepEqual(value.bdcConfig, original);
});
test('critério inutilizável do apresentador usa rótulo próprio e imagem prevalece sobre raiz', () => {
    const data = { state: 'ready', selectionCriterion: 'unusable', local: { cloudPercent: 3 } };
    assert.equal(grid(data).scope.qualityLabel, 'BDC.STRATEGY_local_unusable');
    data.local.selectionCriterion = 'cloud';
    assert.equal(grid(data).scope.qualityLabel, 'BDC.STRATEGY_local_cloud');
});
test('formulário usa coleção dinâmica com título e identificador e traduções distintas de qualidade', () => {
    const template = fs.readFileSync(path.join(client, 'views/campaign-form-modal.tpl.html'), 'utf8');
    assert.match(template, /value="cbers" ng-disabled="bdc.source !== 'bdc'"/);
    assert.match(template, /ng-change="onBdcCollectionChange\(\)"/);
    assert.match(template, /ng-options="entry.id as \(\(entry.title \|\| entry.id\)/);
    assert.match(template, /strategy in bdcStrategies\(\)/);
    for (const lang of ['pt-BR', 'en', 'id']) {
        const bdc = JSON.parse(fs.readFileSync(path.join(client, 'i18n', lang + '.json'))).BDC;
        const keys = ['STRATEGY_local_cloud', 'STRATEGY_catalog_cloud', 'QUALITY_CMASK', 'QUALITY_CATALOG', 'QUALITY_DATE', 'DATE_FALLBACK_NOTICE'];
        keys.forEach(key => assert.ok(bdc[key], lang + ': ' + key));
        assert.notEqual(bdc.STRATEGY_local_cloud, bdc.STRATEGY_catalog_cloud);
        assert.notEqual(bdc.LOCAL_CLOUD, bdc.SCENE_CLOUD);
    }
});
test('CMASK com escolha pelo catálogo distingue critério e origem da medida', () => {
    const data = { state: 'ready', selectionCriterion: 'catalog_cloud',
        local: { qualitySource: 'local_cmask', cloudPercent: 2, sceneCloudPercent: 40 } };
    const scope = grid(data).scope;
    assert.equal(scope.selectionCriterionLabel, 'BDC.STRATEGY_catalog_cloud');
    assert.equal(scope.qualityLabel, 'BDC.QUALITY_CMASK');
    data.local.qualitySource = 'date';
    assert.equal(grid(data).scope.selectionCriterionLabel, 'BDC.QUALITY_DATE');
});
test('formulário, mosaico e offline compartilham sintaxe CBERS e limite de identificador', () => {
    for (const id of ['mosaic-cbers4a-paraiba-3m-1', 'mosaic-cbers4-brazil-3m-1', 'CB9-MUX-1', 'CB3Z-MUX_2', 'CBERS9-MUX-1', 'CB4-' + 'x'.repeat(176)]) {
        const value = campaign(); value.bdcConfig.collection = id;
        assert.equal(open(value, { collections: [entry(id)] }).bdcValidationError(), null, id);
        assert.equal(offline(value), true, id);
        assert.equal(mosaic(value).bdcAvailable, true, id);
    }
    for (const id of ['CB44-MUX', 'CBERS44-MUX', 'CB4-MUX.1', 'CB4-MUX\n', 'CB4-MUX\r', 'CB4-MUX\nTAIL', 'CB4-' + 'x'.repeat(177)]) {
        const value = campaign(); value.bdcConfig.collection = id;
        assert.ok(open(value, { collections: [entry(id)] }).bdcValidationError(), id);
        assert.equal(offline(value), false, id);
        assert.equal(mosaic(value).bdcAvailable, false, id);
    }
});
test('listagem administrativa apresenta CBERS e transmite filtros de sensor e nuvens do catálogo', () => {
    let controller;
    const requests = [];
    const scope = { $root: {}, $on() {} };
    vm.runInNewContext(fs.readFileSync(path.join(client, 'controllers/admin-campaign.js'), 'utf8'), {
        Application: { controller(name, fn) { controller = fn; } }
    });
    const http = { get(url) {
        const request = { url, then(success) { this.success = success; return this; } };
        requests.push(request); return request;
    } };
    controller(scope, http, {}, {}, { search: () => ({}) }, () => {}, { error() {} }, { core: { defaults: () => ({}) } });
    scope.loadFilterOptions();
    requests.at(-1).success({ data: { success: true, data: { imageTypes: ['landsat', 'cbers'], bdcSelectionStrategies: ['catalog_cloud'] } } });
    assert.deepEqual(Array.from(scope.availableImageTypes), ['landsat', 'cbers']);
    assert.equal(scope.optionLabel('cbers'), 'CBERS');
    assert.equal(scope.optionLabel('catalog_cloud'), 'Menor cobertura de nuvens da cena no catálogo');
    assert.equal(scope.optionLabel('local_unusable'), 'Menor área local inutilizável');
    scope.filters.imageType = 'cbers'; scope.filters.bdcSelectionStrategy = 'catalog_cloud';
    scope.loadCampaigns();
    assert.match(requests.at(-1).url, /imageType=cbers/);
    assert.match(requests.at(-1).url, /bdcSelectionStrategy=catalog_cloud/);
    assert.equal(scope.activeFilters().find(item => item.key === 'imageType').value, 'CBERS');
    const template = fs.readFileSync(path.join(client, 'views/admin-campaigns.tpl.html'), 'utf8');
    assert.match(template, /ng-repeat="value in availableImageTypes track by value"/);
    assert.match(template, /optionLabel\(campaign.imageType \|\| 'landsat'\)/);
});
test('raio permanece editável para cobertura do catálogo e qualidade local, inclusive valor salvo inválido', () => {
    const template = fs.readFileSync(path.join(client, 'views/campaign-form-modal.tpl.html'), 'utf8');
    const input = template.match(/<input\b[^>]*id="campaign-bdc-radius"[^>]*>/)[0];
    assert.doesNotMatch(input, /ng-if|ng-show|ng-hide|ng-disabled|readonly/);
    const group = template.slice(template.lastIndexOf('<div', template.indexOf(input)), template.indexOf('</div>', template.indexOf(input)));
    assert.doesNotMatch(group, /ng-if|ng-show|ng-hide/);
    assert.match(group, /selectionStrategy === 'catalog_cloud' \? 'BDC.COVERAGE_RADIUS' : 'BDC.QUALITY_RADIUS'/);
    assert.match(group, /selectionStrategy === 'catalog_cloud' \? 'BDC.COVERAGE_RADIUS_HELP' : 'BDC.QUALITY_RADIUS_HELP'/);
    for (const strategy of ['catalog_cloud', 'local_cloud']) {
        const value = campaign(); value.bdcConfig.selectionStrategy = strategy; value.bdcConfig.bufferRadiusM = 50;
        const scope = open(value, { collections: [entry(value.bdcConfig.collection, ['local_cloud', 'catalog_cloud'])] });
        assert.ok(scope.bdcValidationError());
        assert.equal(value.bdcConfig.bufferRadiusM, 50);
        value.bdcConfig.bufferRadiusM = 1000;
        assert.equal(scope.bdcValidationError(), null);
    }
    for (const lang of ['pt-BR', 'en', 'id']) {
        const bdc = JSON.parse(fs.readFileSync(path.join(client, 'i18n', lang + '.json'))).BDC;
        for (const key of ['COVERAGE_RADIUS', 'QUALITY_RADIUS', 'COVERAGE_RADIUS_HELP', 'QUALITY_RADIUS_HELP']) assert.ok(bdc[key]);
    }
});
test('mosaicos CBERS usam identificador seguro e apenas nuvens do catálogo em formulário, mosaico e offline', () => {
    for (const id of ['mosaic-cbers4a-paraiba-3m-1', 'mosaic-cbers4-brazil-3m-1']) {
        const value = campaign(); value.bdcConfig.collection = id;
        const scope = open(value, { collections: [entry(id, ['local_cloud', 'catalog_cloud'])] });
        assert.equal(scope.bdcValidationError(), null, id);
        assert.deepEqual(Array.from(scope.bdcStrategies()), ['catalog_cloud']);
        assert.equal(mosaic(value).bdcAvailable, true);
        assert.equal(offline(value), true);
        value.bdcConfig.selectionStrategy = 'local_cloud';
        assert.ok(scope.bdcValidationError());
        assert.equal(offline(value), false);
    }
    for (const id of ['mosaic-cbers44-brazil-1', 'mosaic-cbers4A-brazil-1', 'mosaic-cbers4-brazil.1',
        'mosaic-cbers4-brazil-1\n', 'mosaic-cbers4-../bad', 'mosaic-cbers4-' + 'x'.repeat(168), 'mosaic-other-brazil-1']) {
        const value = campaign(); value.bdcConfig.collection = id;
        const collection = entry(id); collection.title = 'CBERS-4A/WFI3M Paraíba';
        assert.ok(open(value, { collections: [collection] }).bdcValidationError(), id);
        assert.equal(mosaic(value).bdcAvailable, false, id);
        assert.equal(offline(value), false, id);
    }
});
test('cena global CMASK mantém medida local e nuvens da cena com critério do catálogo', () => {
    const data = { state: 'ready', selectionCriterion: 'cloud',
        local: { qualitySource: 'local_cmask', cloudPercent: 1, sceneCloudPercent: 60 },
        global: { qualitySource: 'local_cmask', selectionCriterion: 'catalog_cloud', cloudPercent: 12, sceneCloudPercent: 30 } };
    const { scope, template } = grid(data, 'global');
    assert.equal(scope.selectionCriterionLabel, 'BDC.STRATEGY_catalog_cloud');
    assert.equal(scope.qualitySource, 'local_cmask');
    assert.equal(scope.qualityLabel, 'BDC.QUALITY_CMASK');
    assert.equal(scope.image, data.global);
    assert.equal(scope.image.cloudPercent, 12);
    assert.equal(scope.image.sceneCloudPercent, 30);
    for (const [field, label] of [['cloudPercent', 'LOCAL_CLOUD'], ['sceneCloudPercent', 'SCENE_CLOUD']]) {
        const paragraph = template.match(new RegExp('<p ng-if="([^"]*)">[^<]*image\\.' + field + ' \\| number:1[^<]*</p>'));
        assert.ok(paragraph, field);
        assert.ok(paragraph[0].includes("'BDC." + label + "' | i18n"));
        assert.equal(vm.runInNewContext(paragraph[1], { qualitySource: scope.qualitySource, image: scope.image }), true);
    }
    delete data.global.selectionCriterion;
    data.selectionCriterion = 'catalog_cloud';
    assert.equal(grid(data, 'global').scope.selectionCriterionLabel, 'BDC.STRATEGY_catalog_cloud');
});
