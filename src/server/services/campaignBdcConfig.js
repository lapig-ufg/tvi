'use strict';

const { isCompatibleCollection, selectionStrategies } = require('./bdcCollectionPolicy');
const CONFIG_FIELDS = ['schemaVersion', 'collection', 'selectionStrategy', 'bufferRadiusM',
    'periodPolicy', 'profiles', 'defaultProfile', 'selectionRevision'];

function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function copyConfig(config) {
    if (!object(config)) return null;
    const result = {};
    CONFIG_FIELDS.forEach(field => {
        if (config[field] !== undefined) result[field] = Array.isArray(config[field]) ? config[field].slice() : config[field];
    });
    return result;
}

function normalizeBdcConfig(campaign) {
    if (campaign && campaign.imagerySource === 'stac') {
        return { imagerySource: 'stac', stacVisualization: campaign.stacVisualization != null ? campaign.stacVisualization : 'original' };
    }
    if (!campaign || campaign.imagerySource !== 'bdc') return {};
    return { imagerySource: 'bdc', bdcConfig: copyConfig(campaign.bdcConfig) };
}

function selectionPolicy(campaign) {
    const config = campaign.bdcConfig || {};
    return JSON.stringify([campaign.imageType, config.collection, config.selectionStrategy,
        config.bufferRadiusM, config.periodPolicy]);
}

function validateBdcConfig(input, catalog, previous) {
    const campaign = Object.assign({}, previous, input);
    const source = campaign.imagerySource;
    const invalid = (field, error) => ({ field, error });
    const protectedFields = source === 'bdc' || (previous && previous.imagerySource === 'bdc')
        ? ['imagerySource', 'bdcConfig', 'imageType', 'useDynamicMaps', 'wmsConfig'] : ['imagerySource', 'bdcConfig'];
    protectedFields.push('stacVisualization');
    if (source === 'stac' || (previous && previous.imagerySource) === 'stac') {
        protectedFields.push('imageType', 'useDynamicMaps', 'wmsConfig', 'visParams', 'defaultVisParam');
    }
    const dottedField = Object.keys(input).find(field => field.includes('.') && protectedFields.includes(field.split('.')[0]));
    if (dottedField) return invalid(dottedField, 'Envie a configuração completa do campo, sem caminhos pontuados.');
    if (source === 'stac') {
        const sentinel = campaign.imageType === 'sentinel-2';
        if (!sentinel && campaign.imageType !== 'landsat') return invalid('imageType', 'Selecione Landsat ou Sentinel-2.');
        if (campaign.useDynamicMaps !== true || (campaign.wmsConfig && campaign.wmsConfig.enabled)) {
            return invalid('useDynamicMaps', 'O STAC requer mapas dinâmicos e WMS desabilitado.');
        }
        const first = Number(campaign.initialYear), last = Number(campaign.finalYear);
        if (!Number.isInteger(first) || !Number.isInteger(last) || first < (sentinel ? 2017 : 1985) ||
            first > last || last > new Date().getFullYear()) return invalid('initialYear', 'Período incompatível com o sensor STAC.');
        const options = sentinel ? ['tvi-green', 'tvi-red', 'tvi-rgb', 'tvi-ndvi'] :
            ['landsat-tvi-true', 'landsat-tvi-agri', 'landsat-tvi-false', 'landsat-tvi-ndvi'];
        const profiles = campaign.visParams;
        if (!Array.isArray(profiles) || !profiles.length || profiles.some(p => !options.includes(p)) ||
            new Set(profiles).size !== profiles.length || !profiles.includes(campaign.defaultVisParam != null ? campaign.defaultVisParam : profiles[0])) {
            return invalid('visParams', 'Selecione composições STAC compatíveis com o sensor e o perfil padrão.');
        }
        const mode = campaign.stacVisualization != null ? campaign.stacVisualization : 'original';
        if (!['original', 'calibrated'].includes(mode)) return invalid('stacVisualization', 'Visualização STAC inválida.');
        return { value: { imagerySource: 'stac', stacVisualization: mode,
            initialYear: first, finalYear: last, defaultVisParam: campaign.defaultVisParam != null ? campaign.defaultVisParam : profiles[0] } };
    }
    if (source !== undefined && source !== null && source !== '' && source !== 'bdc') {
        return invalid('imagerySource', 'Fonte de imagens inválida.');
    }
    if (campaign.imageType === 'cbers' && source !== 'bdc') {
        return invalid('imagerySource', 'O sensor CBERS requer a fonte de imagens BDC.');
    }
    if (source !== 'bdc') {
        if ((previous && previous.imagerySource) === 'stac') return { value: { imagerySource: null } };
        return { value: previous && previous.bdcConfig
            ? { imagerySource: null, bdcConfig: copyConfig(previous.bdcConfig) } : {} };
    }
    if (!['landsat', 'sentinel-2', 'cbers'].includes(campaign.imageType)) {
        return invalid('imageType', 'O BDC requer o sensor Landsat, Sentinel-2 ou CBERS.');
    }
    if (campaign.useDynamicMaps !== true) {
        return invalid('useDynamicMaps', 'A fonte BDC requer mapas dinâmicos.');
    }
    const initialYear = Number(campaign.initialYear), finalYear = Number(campaign.finalYear);
    if (!Number.isInteger(initialYear) || !Number.isInteger(finalYear) || initialYear < 1970
        || finalYear > new Date().getFullYear() || initialYear > finalYear) {
        return invalid('initialYear', 'Informe um intervalo de anos entre 1970 e o ano atual, em ordem crescente.');
    }
    if (campaign.wmsConfig && campaign.wmsConfig.enabled) {
        return invalid('wmsConfig', 'A fonte BDC não pode ser combinada com WMS.');
    }
    const config = campaign.bdcConfig;
    if (!object(config)) return invalid('bdcConfig', 'Informe a configuração BDC.');
    if (config.schemaVersion !== 1) return invalid('bdcConfig.schemaVersion', 'Versão da configuração BDC inválida.');
    if (!isCompatibleCollection(campaign.imageType, config.collection)) {
        return invalid('bdcConfig.collection', 'Coleção BDC incompatível com o sensor selecionado.');
    }
    if (!['local_cloud', 'local_unusable', 'catalog_cloud'].includes(config.selectionStrategy)) {
        return invalid('bdcConfig.selectionStrategy', 'Estratégia de seleção BDC inválida.');
    }
    if (typeof config.bufferRadiusM !== 'number' || !Number.isFinite(config.bufferRadiusM)
        || config.bufferRadiusM < 100 || config.bufferRadiusM > 5000) {
        return invalid('bdcConfig.bufferRadiusM', 'O raio de qualidade deve estar entre 100 e 5.000 metros.');
    }
    if (config.periodPolicy !== 'tvi-seasonal-v1') {
        return invalid('bdcConfig.periodPolicy', 'Política de períodos BDC inválida.');
    }
    const collection = catalog && Array.isArray(catalog.collections)
        && catalog.collections.find(entry => entry.id === config.collection);
    if (!collection || !Array.isArray(collection.profiles) || !collection.profiles.length) {
        return invalid('bdcConfig.collection', 'O catálogo BDC não disponibilizou as composições desta coleção.');
    }
    if (!selectionStrategies(collection).includes(config.selectionStrategy)) {
        return invalid('bdcConfig.selectionStrategy', 'O catálogo BDC não anunciou suporte à estratégia selecionada para esta coleção.');
    }
    const allowed = new Set(collection.profiles.filter(profile => profile && typeof profile.id === 'string').map(profile => profile.id));
    if (!Array.isArray(config.profiles) || !config.profiles.length || config.profiles.length > 32
        || config.profiles.some(profile => typeof profile !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(profile) || !allowed.has(profile))) {
        return invalid('bdcConfig.profiles', 'Selecione composições disponíveis no catálogo BDC da coleção.');
    }
    if (!config.profiles.includes(config.defaultProfile)) {
        return invalid('bdcConfig.defaultProfile', 'A composição padrão deve pertencer às composições selecionadas.');
    }
    const priorRevision = previous && previous.bdcConfig && previous.bdcConfig.selectionRevision;
    const revision = Number.isSafeInteger(priorRevision) && priorRevision > 0 ? priorRevision : 0;
    const unchanged = previous && previous.imagerySource === 'bdc' && selectionPolicy(previous) === selectionPolicy(campaign);
    const value = copyConfig(config);
    value.profiles = [...new Set(config.profiles)];
    value.selectionRevision = unchanged && revision ? revision : revision + 1;
    return { value: { imagerySource: 'bdc', bdcConfig: value } };
}

module.exports = { normalizeBdcConfig, validateBdcConfig };
