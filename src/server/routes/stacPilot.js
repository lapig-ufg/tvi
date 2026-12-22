'use strict';

const axios = require('axios');

function recipe(campaign, point, query) {
    const layer = {landsat: 'landsat', 'sentinel-2': 's2_harmonized'}[campaign.imageType];
    const z = campaign.zoomLevel != null ? campaign.zoomLevel : 13;
    if (query.compare !== undefined && (query.compare !== '1' ||
        (campaign.wmsConfig && campaign.wmsConfig.enabled) || campaign.imagerySource === 'bdc' || campaign.useDynamicMaps !== true ||
        !Array.isArray(campaign.visParams) || !campaign.visParams.includes(query.visparam))) return null;
    const year = Number(query.year);
    const month = Number(query.month);
    const {lon, lat} = point;
    if (!['landsat', 's2_harmonized'].includes(layer) || !Number.isInteger(z) || z < 10 || z > 18 ||
        !Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon >= 180 || Math.abs(lat) > 85.05112877 ||
        !Number.isInteger(campaign.initialYear) || !Number.isInteger(campaign.finalYear) ||
        !Number.isInteger(year) || year < campaign.initialYear || year > campaign.finalYear ||
        !Number.isInteger(month) || month < 1 || month > 12 ||
        Object.keys(query).some(k => !['year', 'month', 'visparam', 'compare'].includes(k)) ||
        !Object.values(query).every(v => typeof v === 'string') ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(query.visparam || '')) return null;
    const x = Math.floor((lon + 180) / 360 * 2 ** z);
    const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * 2 ** (z - 1));
    return {path: '/api/layers/' + [layer, x, y, z].join('/'),
        params: {period: 'MONTH', year, month, visparam: query.visparam, campaign_id: campaign._id, provider: 'stac'}};
}

module.exports = function(app) {
    const {context} = require('../services/bdcPointAccess')(app);
    app.get('/service/points/:pointId/stac-pilot', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const allowed = process.env.TVI_STAC_PILOT_CAMPAIGN;
        if (!allowed) return res.sendStatus(404);
        if (!req.session || !req.session.admin || !req.session.admin.superAdmin) return res.sendStatus(403);
        try {
            const {campaign, point} = await context(req, req.params.pointId, allowed);
            if (campaign._id !== allowed || point.campaign !== allowed) return res.sendStatus(404);
            const tile = recipe(campaign, point, req.query);
            if (!tile) return res.sendStatus(422);
            const url = new URL(tile.path, app.config.tilesApi.baseUrl);
            if (url.protocol !== 'https:' || url.username || url.password) return res.sendStatus(503);
            const auth = await app.services.tilesApiService.getAuthFromRequest(req);
            if (!auth || !auth.username || !auth.password) return res.sendStatus(403);
            const reply = await axios.get(url.href, {
                headers: req.query.compare === '1' ? {'X-STAC-Source': 'microsoft'} : {},
                params: tile.params, auth, responseType: 'arraybuffer',
                timeout: 25000, maxContentLength: 1048576, maxRedirects: 0, validateStatus: () => true});
            if ([429, 503].includes(reply.status)) {
                const delay = reply.headers['retry-after'];
                if (/^\d+$/.test(delay)) res.set('Retry-After', delay);
                return res.sendStatus(reply.status);
            }
            if ([403, 404, 409, 422].includes(reply.status)) return res.sendStatus(reply.status);
            if (reply.status === 200 && reply.headers['x-tile-status'] === 'no_data') {
                res.set('X-Tile-Status', 'no_data');
                return res.status(204).end();
            }
            if (reply.status !== 200 || reply.headers['x-tile-provider'] !== 'stac' ||
                !Buffer.isBuffer(reply.data) || reply.data.length < 24 ||
                reply.data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
                reply.data.readUInt32BE(16) !== 256 || reply.data.readUInt32BE(20) !== 256) return res.sendStatus(502);
            let reference;
            if (req.query.compare === '1') {
                if (reply.headers['x-stac-source'] !== 'microsoft') return res.sendStatus(502);
                const {period, year, month, visparam} = tile.params;
                const gee = await axios.get(url.href, {
                    params: {period, year, month, visparam,
                        ...(campaign.imageType === 'landsat' ? {compositeMode: 'BEST_IMAGE'} : {})},
                    responseType: 'arraybuffer', timeout: 25000, maxContentLength: 1048576,
                    maxRedirects: 0, validateStatus: () => true
                });
                if ([429, 503].includes(gee.status)) {
                    const delay = gee.headers['retry-after'];
                    if (/^\d+$/.test(delay)) res.set('Retry-After', delay);
                    return res.sendStatus(gee.status);
                }
                if (gee.headers['x-tile-status'] === 'no_data') return res.status(204).end();
                if (gee.status !== 200 || gee.headers['x-tile-error'] || gee.headers['x-error-reason'] ||
                    !Buffer.isBuffer(gee.data)) return res.sendStatus(502);
                const magic = gee.data.subarray(0, 8).toString('hex');
                const format = magic === '89504e470d0a1a0a' ? 'png' : magic.startsWith('ffd8ff') ? 'jpeg' : null;
                if (!format) return res.sendStatus(502);
                reference = 'data:image/' + format + ';base64,' + gee.data.toString('base64');
            }
            const after = await context(req, req.params.pointId, allowed);
            if (JSON.stringify(recipe(after.campaign, after.point, req.query)) !== JSON.stringify(tile)) {
                return res.sendStatus(409);
            }
            if (reference) {
                return res.json({gee: reference, stac: 'data:image/png;base64,' + reply.data.toString('base64'),
                    xyz: tile.path.split('/').slice(-3).join('/')});
            }
            res.set('X-Tile-Provider', 'stac');
            res.set('Content-Type', 'image/png');
            return res.send(reply.data);
        } catch (error) {
            return res.sendStatus([401, 403, 404, 409].includes(error.status) ? error.status : 503);
        }
    });
};
