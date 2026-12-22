'use strict';

const axios = require('axios');
const { serviceToken } = require('../services/stacToken');
const { validateBdcConfig } = require('../services/campaignBdcConfig');

function tileRequest({ campaign, point }, params, query) {
    if (campaign.imagerySource !== 'stac' || point.campaign !== campaign._id) return null;
    const config = validateBdcConfig(campaign).value;
    if (!config || params.layer !== (campaign.imageType === 'landsat' ? 'landsat' : 's2_harmonized')) return null;
    const { year, period, visparam, month } = query;
    if (Object.keys(query).some(k => !['year', 'period', 'visparam', 'month'].includes(k)) ||
        !campaign.visParams.includes(visparam) || !['WET', 'DRY', 'MONTH'].includes(period) ||
        typeof year !== 'string' || !/^\d{4}$/.test(year) || +year < config.initialYear || +year > config.finalYear ||
        (period === 'MONTH' ? typeof month !== 'string' || !/^(?:[1-9]|1[0-2])$/.test(month) : month !== undefined)) return null;
    const { lon, lat } = point;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon >= 180 || Math.abs(lat) > 85.05112877 ||
        ![params.x, params.y, params.z].every(v => /^\d{1,6}$/.test(v))) return null;
    const [x, y, z] = [params.x, params.y, params.z].map(Number);
    if (z < 6 || z > 18) return null;
    const n = 2 ** z;
    const centerX = Math.floor((lon + 180) * n / 360);
    const centerY = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * n / 2);
    if (x >= n || y >= n || Math.abs(x - centerX) > 2 || Math.abs(y - centerY) > 2) return null;
    return {
        path: '/api/layers/' + [params.layer, x, y, z].join('/'),
        mode: config.stacVisualization,
        params: { provider: 'stac', campaign_id: campaign._id, year: +year, period, visparam,
            ...(month ? { month: +month } : {}) }
    };
}

module.exports = function (app) {
    const { context } = require('../services/bdcPointAccess')(app);
    app.get('/service/points/:pointId/stac/:layer/:x/:y/:z', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        try {
            const current = async () => tileRequest(await context(req, req.params.pointId), req.params, req.query);
            const tile = await current();
            if (!tile) return res.sendStatus(422);
            const url = new URL(tile.path, app.config.tilesApi.baseUrl);
            const token = serviceToken();
            if (url.protocol !== 'https:' || url.username || url.password || !token || token.length < 32 || /\s/.test(token)) {
                return res.sendStatus(503);
            }
            const response = await axios.get(url.href, {
                headers: { Authorization: 'Bearer ' + token, 'X-STAC-Source': 'microsoft', 'X-STAC-Visualization': tile.mode },
                params: tile.params, responseType: 'arraybuffer', timeout: 25000,
                maxContentLength: 1048576, maxRedirects: 0, validateStatus: () => true
            });
            const { status, headers, data } = response;
            if ([429, 503].includes(status)) {
                if (/^\d+$/.test(headers['retry-after'])) res.set('Retry-After', headers['retry-after']);
                return res.sendStatus(status);
            }
            if (status !== 200) return res.sendStatus([403, 404, 409, 422].includes(status) ? status : 502);
            if (JSON.stringify(await current()) !== JSON.stringify(tile)) return res.sendStatus(409);
            if (headers['x-tile-status'] === 'no_data') res.set('X-Tile-Status', 'no_data');
            if (headers['x-tile-provider'] !== 'stac' || headers['x-stac-source'] !== 'microsoft' ||
                headers['x-stac-visualization'] !== tile.mode || !Buffer.isBuffer(data) || data.length < 24 ||
                data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
                data.readUInt32BE(16) !== 256 || data.readUInt32BE(20) !== 256) return res.sendStatus(502);
            res.set('X-STAC-Visualization', tile.mode);
            res.set('Content-Type', 'image/png');
            res.set('Content-Length', String(data.length));
            return res.end(data);
        } catch (err) {
            return res.sendStatus([401, 403, 404, 409].includes(err.status) ? err.status : 503);
        }
    });
};
