'use strict';

const axios = require('axios');
const { serviceToken } = require('../services/stacToken');
const { validateBdcConfig } = require('../services/campaignBdcConfig');

module.exports = function (app) {
    const { context } = require('../services/bdcPointAccess')(app);
    app.get('/service/points/:pointId/stac/series', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        try {
            const id = req.params.pointId;
            const { campaign, point } = await context(req, id);
            const config = validateBdcConfig(campaign).value;
            if (!config || config.imagerySource !== 'stac' || campaign.showTimeseries === false ||
                point.campaign !== campaign._id) return res.sendStatus(403);
            const { first, last } = req.query;
            if (![first, last].every(v => typeof v === 'string' && /^\d{4}$/.test(v)) ||
                +first < config.initialYear || +last > config.finalYear || +first > +last) {
                return res.sendStatus(422);
            }
            const token = serviceToken();
            const url = new URL('/api/layers/stac/series', app.config.tilesApi.baseUrl);
            if (url.protocol !== 'https:' || url.username || url.password ||
                !token || token.length < 32 || /\s/.test(token)) return res.sendStatus(503);
            const response = await axios.get(url.href, {
                params: { campaign_id: campaign._id, point_id: id, first, last },
                headers: { Authorization: 'Bearer ' + token },
                timeout: 10000, maxRedirects: 0, maxContentLength: 4194304,
                validateStatus: () => true
            });
            const { data, status } = response;
            if (status !== 200) return res.sendStatus([403, 404, 409, 422, 429, 503].includes(status) ? status : 502);
            const layer = campaign.imageType === 'landsat' ? 'landsat' : 's2_harmonized';
            if (!data || data.source !== 'microsoft' || data.layer !== layer || !Array.isArray(data.rows) ||
                !Number.isInteger(data.retryAfter) || data.retryAfter < 0) return res.sendStatus(502);
            return res.json(data);
        } catch (error) {
            return res.sendStatus([401, 403, 404, 409].includes(error.status) ? error.status : 503);
        }
    });
};
