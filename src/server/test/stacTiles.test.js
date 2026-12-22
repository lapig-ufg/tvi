'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

test('proxy STAC restringe ponto, origem, perfil e visualização antes de servir imagens', async t => {
    const previous = process.env.TILES_STAC_SERVICE_TOKEN;
    const shared = process.env.STAC_SERVICE_TOKEN;
    delete process.env.STAC_SERVICE_TOKEN;
    t.after(() => {
        if (shared === undefined) delete process.env.STAC_SERVICE_TOKEN;
        else process.env.STAC_SERVICE_TOKEN = shared;
        if (previous === undefined) delete process.env.TILES_STAC_SERVICE_TOKEN;
        else process.env.TILES_STAC_SERVICE_TOKEN = previous;
    });
    let route;
    const campaign = {_id:'c', initialYear:2020,finalYear:2024, imageType:'sentinel-2',
        imagerySource:'stac',stacVisualization:'calibrated',useDynamicMaps:true,visParams:['tvi-red']};
    const point = {_id:'p',campaign:'c',lat:-16.7,lon:-49.4};
    const app = {get:(_,handler)=>{route=handler;},config:{tilesApi:{baseUrl:'https://tiles.example.org'}},
        repository:{collections:{points:{findOne:async q=>q.campaign===point.campaign?point:null},
            campaign:{findOne:async()=>campaign}}}};
    require('../routes/stacTiles')(app);
    const req = {params:{pointId:'p',layer:'s2_harmonized',x:'2971',y:'4481',z:'13'},
        query:{year:'2024',period:'WET',visparam:'tvi-red'}};
    const headers={};
    const res={set:(k,v)=>{headers[k]=v;},sendStatus:s=>s,end:data=>data};
    const data=Buffer.from('89504e470d0a1a0a0000000d494844520000010000000100','hex');
    const reply={status:200,headers:{'x-tile-provider':'stac','x-stac-source':'microsoft',
        'x-stac-visualization':'calibrated'},data};
    const get=t.mock.method(axios,'get',async()=>reply);
    assert.equal(await route(req,res),401);
    req.session={user:{campaign:{_id:'other'}}};
    assert.equal(await route(req,res),404);
    req.session.user.campaign._id='c';
    delete process.env.TILES_STAC_SERVICE_TOKEN;
    assert.equal(await route(req,res),503);
    process.env.TILES_STAC_SERVICE_TOKEN='x'.repeat(36);
    for (const change of [{year:'2019'},{visparam:'other'},{provider:'aws'},{period:'MONTH'},{month:'1'}]) {
        assert.equal(await route({...req,query:{...req.query,...change}},res),422);
    }
    assert.equal(await route({...req,params:{...req.params,x:'3123'}},res),422);
    assert.equal(get.mock.callCount(),0);
    assert.equal(await route(req,res),data);
    const [url,config]=get.mock.calls[0].arguments;
    delete process.env.TILES_STAC_SERVICE_TOKEN;
    process.env.STAC_SERVICE_TOKEN = 'y'.repeat(36);
    assert.equal(await route(req,res),data);
    assert.equal(get.mock.calls[1].arguments[1].headers.Authorization, 'Bearer ' + 'y'.repeat(36));
    assert.equal(url,'https://tiles.example.org/api/layers/s2_harmonized/2971/4481/13');
    assert.equal(config.params.provider,'stac');
    assert.equal(config.headers['X-STAC-Source'],'microsoft');
    assert.equal(config.headers['X-STAC-Visualization'],'calibrated');
    assert.equal(config.maxRedirects,0);
    const express = require('express');
    const serverApp = express();
    serverApp.config = app.config;
    serverApp.repository = app.repository;
    serverApp.use((request, response, next) => {
        request.session = req.session;
        next();
    });
    require('../routes/stacTiles')(serverApp);
    const server = serverApp.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await require('node:events').once(server, 'listening');
    const payload = Buffer.concat([data, Buffer.alloc(65536)]);
    reply.data = payload;
    const response = await fetch('http://127.0.0.1:' + server.address().port +
        '/service/points/p/stac/s2_harmonized/2971/4481/13?year=2024&period=WET&visparam=tvi-red');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('etag'), null);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload);
    reply.headers['x-stac-source']='aws';
    assert.equal(await route(req,res),502);
    reply.status=429;
    reply.headers['retry-after']='35';
    assert.equal(await route(req,res),429);
    assert.equal(headers['Retry-After'],'35');
    get.mock.mockImplementation(async()=>{campaign.imagerySource='bdc';return {...reply,status:200};});
    assert.equal(await route(req,res),409);
});

test('mapas STAC utilizam a fila e restringem o perfil ao da campanha', () => {
    const source = require('node:fs').readFileSync(require.resolve('../../client/others/directives.js'), 'utf8');
    const context = {};
    require('node:vm').runInNewContext(source.slice(0, source.indexOf('/**')), context);
    const scope = {
        year: 2023, period: 'DRY', pointId: 'a b', selectedVisparam: 'tvi-green',
        stacConfig: { profiles: ['tvi-rgb', 'tvi-ndvi'], profile: 'tvi-rgb' }
    };
    const url = context.stacTileUrl(scope, 's2_harmonized');
    assert.equal(url, '/service/points/a%20b/stac/s2_harmonized/{x}/{y}/{z}?year=2023&period=DRY&visparam=tvi-rgb');
    scope.stacConfig.month = 8;
    assert.match(context.stacTileUrl(scope, 'landsat'), /period=MONTH&month=8&visparam=/);
    scope.stacConfig.month = null;
    assert.equal(context.stacTileUrl(scope, 's2_harmonized'), url);
    scope.stacProfile = 'tvi-ndvi';
    assert.match(context.stacTileUrl(scope, 's2_harmonized'), /visparam=tvi-ndvi$/);
    const injector = { get(name) {
        assert.equal(name, 'bdcQueuedTileLayer');
        return { create(path, options, withinBounds) {
            scope.lon = -49.42;
            scope.lat = -16.7;
            assert.ok(withinBounds({x:2971,y:4481,z:13}));
            assert.ok(!withinBounds({x:2974,y:4481,z:13}));
            return { path, on() {} };
        } };
    } };
    assert.equal(context.campaignTileLayer(scope, injector, url, { attribution: 'Sentinel-2' }).path, url);
});
