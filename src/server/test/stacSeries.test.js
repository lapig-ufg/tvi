'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

test('série STAC restringe a campanha, o ponto e o período sem fallback', async t => {
    const old = process.env.TILES_STAC_SERVICE_TOKEN;
    process.env.TILES_STAC_SERVICE_TOKEN = 'x'.repeat(64);
    t.after(() => {
        if (old === undefined) delete process.env.TILES_STAC_SERVICE_TOKEN;
        else process.env.TILES_STAC_SERVICE_TOKEN = old;
    });
    const campaign = {_id:'cp', imagerySource:'stac', useDynamicMaps:true, imageType:'landsat',
        visParams:['landsat-tvi-agri'],initialYear:1988,finalYear:2026};
    let route;
    const app = {get:(_,fn)=>{route=fn;},config:{tilesApi:{baseUrl:'https://tiles.example.org'}},
        repository:{collections:{campaign:{findOne:async()=>campaign},
            points:{findOne:async q=>q.campaign==='cp'?{_id:'p',campaign:'cp'}:null}}}};
    const get = t.mock.method(axios,'get',async()=>({status:200,data:{source:'microsoft',layer:'landsat',rows:[],retryAfter:5}}));
    require('../routes/stacSeries')(app);
    const req={params:{pointId:'p'},query:{first:'1988',last:'2026'},session:{}};
    const res={set(){},sendStatus:n=>n,json:d=>d};
    assert.equal(await route(req,res),401);
    req.session.user={campaign:{_id:'other'}};
    assert.equal(await route(req,res),404);
    req.session.user={campaign};
    req.query.first='1980';
    assert.equal(await route(req,res),422);
    req.query.first='1988';
    assert.equal((await route(req,res)).source,'microsoft');
    assert.equal(get.mock.calls.length,1);
    assert.equal(get.mock.calls[0].arguments[0],'https://tiles.example.org/api/layers/stac/series');
    get.mock.mockImplementation(async()=>{throw new Error();});
    assert.equal(await route(req,res),503);
    campaign.imagerySource='gee';
    assert.equal(await route(req,res),403);
    assert.equal(get.mock.calls.length,2);
});
