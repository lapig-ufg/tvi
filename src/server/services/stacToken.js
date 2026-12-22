'use strict';

const { readFileSync } = require('fs');

function serviceToken() {
    const file = process.env.TILES_STAC_SERVICE_TOKEN_FILE;
    if (!file) return process.env.TILES_STAC_SERVICE_TOKEN === undefined ? process.env.STAC_SERVICE_TOKEN : process.env.TILES_STAC_SERVICE_TOKEN;
    const token = readFileSync(file, 'utf8').replace(/[\r\n]+$/, '');
    if (token.length < 32 || /\s/.test(token)) throw new Error('Token de serviço STAC inválido');
    return token;
}

module.exports = { serviceToken };
