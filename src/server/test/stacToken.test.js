'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');

test('o segredo montado tem precedência e falha sem recorrer ao ambiente', t => {
    const value = randomBytes(32).toString('hex');
    const original = fs.readFileSync;
    let content = value + '\n';
    t.mock.method(fs, 'readFileSync', (file, ...args) =>
        file === '/run/secrets/stac_service_token' ? content : original(file, ...args));
    const { serviceToken } = require('../services/stacToken');
    process.env.TILES_STAC_SERVICE_TOKEN_FILE = '/run/secrets/stac_service_token';
    process.env.STAC_SERVICE_TOKEN = randomBytes(32).toString('hex');
    assert.ok(serviceToken() === value);
    content = 'inválido';
    assert.throws(serviceToken, /Token de serviço STAC inválido/);
});
