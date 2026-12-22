'use strict';

const axios = require('axios');
const { countHumanInspections } = require('./usernameMatcher');

async function candidates(points, filter, current, block) {
    const query = { ...filter, _id: { $ne: current } };
    if (!block) {
        const rows = await points.find(query).project({ _id: 1 }).sort({ index: 1 })
            .limit(2).maxTimeMS(1000).toArray();
        return rows.map(row => row._id);
    }
    const start = block.currentPointOffset + 1;
    const ids = block.pointIds.slice(start, start + 8);
    if (!ids.length) return [];
    query._id.$in = ids;
    const rows = await points.find(query).project({ userName: 1 }).maxTimeMS(1000).toArray();
    const available = new Set(rows.filter(row =>
        countHumanInspections(row.userName) >= block.inspectionRound - 1).map(row => row._id));
    return ids.filter(id => available.has(id)).slice(0, 2);
}

async function schedule(app, points, campaign, filter, current, block) {
    if (campaign.imagerySource !== 'stac') return;
    const token = process.env.TILES_STAC_SERVICE_TOKEN ?? process.env.STAC_SERVICE_TOKEN;
    if (!token || token.length < 32 || /\s/.test(token)) return;
    const url = new URL('/api/layers/stac/inspection', app.config.tilesApi.baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    const ids = await candidates(points, filter, current, block);
    if (!ids.length) return;
    await axios.post(url.href, { campaign_id: campaign._id, point_ids: ids.map(String) }, {
        headers: { Authorization: 'Bearer ' + token }, timeout: 3000, maxRedirects: 0, maxContentLength: 4096
    });
}

module.exports = { schedule, candidates };

function gridLink(campaign, point, base = process.env.MAPGRID_URL) {
    if (!base || campaign.imagerySource !== 'stac' || !point || !point._id ||
        point.campaign !== campaign._id || !['landsat', 'sentinel-2'].includes(campaign.imageType)) return {};
    try {
        const url = new URL(base);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return {};
        url.pathname = url.pathname.replace(/\/?$/, '/') + (campaign.imageType === 'landsat' ? 'landsat' : 'sentinel');
        url.search = new URLSearchParams({ provider: 'stac', campaign: campaign._id, point: point._id }).toString();
        return { mapGridUrl: url.href };
    } catch {
        return {};
    }
}

module.exports.gridLink = gridLink;
