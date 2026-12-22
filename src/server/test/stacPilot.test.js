'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

test('piloto STAC restrito ao ponto e à campanha autorizada', async t => {
    const previous = process.env.TVI_STAC_PILOT_CAMPAIGN;
    t.after(() => {
        if (previous === undefined) delete process.env.TVI_STAC_PILOT_CAMPAIGN;
        else process.env.TVI_STAC_PILOT_CAMPAIGN = previous;
    });
    let route;
    const campaign = {_id:'c', imageType:'landsat', zoomLevel:13, initialYear:2024, finalYear:2024};
    const point = {_id:'p', campaign:'c', lon:-49.4, lat:-16.7};
    const find = row => ({findOne: async () => row});
    require('../routes/stacPilot')({
        get: (_, handler) => { route = handler; },
        repository: {collections:{campaign:find(campaign), points:find(point)}},
        config:{tilesApi:{baseUrl:'https://tiles.example.org'}},
        services:{tilesApiService:{getAuthFromRequest: async () => ({username:'test',password:'test'})}}
    });
    const req = {params:{pointId:'p'}, query:{year:'2024', month:'8', visparam:'landsat-tvi-false'}};
    const headers = {};
    const res = {set:(k,v)=>{headers[k]=v;},sendStatus:s=>s,send:data=>data};
    const get = t.mock.method(axios,'get',async()=>({status:503,headers:{'retry-after':'90'}}));
    delete process.env.TVI_STAC_PILOT_CAMPAIGN;
    assert.equal(await route(req,res),404);
    process.env.TVI_STAC_PILOT_CAMPAIGN = 'c';
    assert.equal(await route(req,res),403);
    req.session = {admin:{superAdmin:{}}};
    req.query.provider = 'gee';
    assert.equal(await route(req,res),422);
    delete req.query.provider;
    assert.equal(get.mock.callCount(),0);
    assert.equal(await route(req,res),503);
    assert.equal(headers['Retry-After'],'90');
    const [url, options] = get.mock.calls[0].arguments;
    assert.equal(url,'https://tiles.example.org/api/layers/landsat/2971/4481/13');
    assert.equal(options.params.provider,'stac');
    assert.equal(options.maxRedirects,0);
    campaign.useDynamicMaps = true;
    campaign.visParams = ['landsat-tvi-false'];
    req.query.compare = '1';
    campaign.wmsConfig = {enabled:true};
    assert.equal(await route(req,res),422);
    delete campaign.wmsConfig;
    res.json = value => value;
    const png = Buffer.from('89504e470d0a1a0a0000000d494844520000010000000100','hex');
    const stac = {status:200,headers:{'x-tile-provider':'stac'},data:png};
    get.mock.mockImplementation(async () => stac);
    assert.equal(await route(req,res),502);
    stac.headers['x-stac-source'] = 'microsoft';
    get.mock.mockImplementation(async (_, opts) => opts.auth ? stac :
        {status:200,headers:{},data:Buffer.from('ffd8ff00','hex')});
    const comparison = await route(req,res);
    assert.equal(comparison.xyz, '2971/4481/13');
    assert.match(comparison.gee, /^data:image\/jpeg/);
    assert.match(comparison.stac, /^data:image\/png/);
    const reference = get.mock.calls.at(-1).arguments[1];
    assert.equal(reference.auth, undefined);
    assert.deepEqual(reference.params, {period:'MONTH', year:2024, month:8,
        visparam:'landsat-tvi-false', compositeMode:'BEST_IMAGE'});
    assert.equal(get.mock.calls.at(-2).arguments[1].headers['X-STAC-Source'], 'microsoft');
    campaign.imageType='sentinel-2';
    campaign.visParams = ['tvi-red'];
    assert.equal(await route(req,res),422);
    req.query.visparam='tvi-red';
    assert.equal((await route(req,res)).xyz, '2971/4481/13');
    assert.deepEqual(get.mock.calls.at(-1).arguments[1].params,
        {period:'MONTH', year:2024, month:8, visparam:'tvi-red'});
    delete req.query.compare;
    const data=Buffer.from('89504e470d0a1a0a0000000d494844520000010000000100','hex');
    get.mock.mockImplementation(async()=>({status:200,headers:{},data}));
    assert.equal(await route(req,res),502);
    get.mock.mockImplementation(async()=>({status:200,headers:{'x-tile-provider':'stac'},data}));
    assert.equal(await route(req,res),data);
    assert.match(get.mock.calls.at(-1).arguments[0],/s2_harmonized/);
});
