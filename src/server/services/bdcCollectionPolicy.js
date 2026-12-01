'use strict';

const legacyCollections = Object.freeze({ landsat: 'landsat-2', 'sentinel-2': 'S2_L2A-1' });

function isCbersCollection(id) {
    return typeof id === 'string' && id.length <= 180 && /^(?:(?:CB\d[A-Z]?|CBERS\d?)-|mosaic-cbers\d[a-z]?-)[A-Za-z0-9_-]+(?![\s\S])/.test(id);
}

function isSupportedCollection(id) {
    return Object.values(legacyCollections).includes(id) || isCbersCollection(id);
}

function isCompatibleCollection(imageType, id) {
    return imageType === 'cbers' ? isCbersCollection(id)
        : Object.prototype.hasOwnProperty.call(legacyCollections, imageType) && legacyCollections[imageType] === id;
}

function selectionStrategies(collection) {
    if (!collection || !isSupportedCollection(collection.id)) return [];
    const supported = collection.id.startsWith('mosaic-cbers') ? ['catalog_cloud'] : isCbersCollection(collection.id) ? ['local_cloud', 'catalog_cloud'] : ['local_cloud', 'local_unusable'];
    if (collection.selectionStrategies === undefined) return isCbersCollection(collection.id) ? [] : supported;
    if (!Array.isArray(collection.selectionStrategies)) return [];
    return supported.filter(strategy => collection.selectionStrategies.includes(strategy));
}

module.exports = { isCbersCollection, isSupportedCollection, isCompatibleCollection, selectionStrategies };
