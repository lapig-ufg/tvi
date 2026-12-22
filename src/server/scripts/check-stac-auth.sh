#!/usr/bin/env bash
set -euo pipefail
umask 077
export NO_PROXY=127.0.0.1 no_proxy=127.0.0.1
cd "$(dirname "$0")/.."
tiles="$(realpath ../../../tiles)"
work="$(mktemp -d /dev/shm/stac-auth.XXXXXXXX)"
cleanup() {
    if [[ -n ${pid:-} ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    fi
    for file in cert key port; do
        if [[ -f "$work/$file" ]]; then unlink "$work/$file"; fi
    done
    rmdir "$work"
}
trap cleanup EXIT
run=(cofre lapig-stac-hml --)
case "${1:-}" in
    --fixture) run=(); echo 'Teste isolado sem cofre' ;;
    '') cofre verificar lapig-stac-hml ;;
    *) exit 2 ;;
esac
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key" -out "$work/cert" -days 1 \
    -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' 2>/dev/null
(
cd "$tiles"
export SKIP_GEE_INIT=true USE_MONGODB_VIS_PARAMS=false
exec "${run[@]}" .venv/bin/python - "$work" "${1:-}" <<'PY'
import os, socket, sys, time
from pathlib import Path
import uvicorn
from fastapi import FastAPI
from app.api import layers
from app.modules.stac import access, service

work = Path(sys.argv[1])
if sys.argv[2] == '--fixture':
    os.environ['STAC_SERVICE_TOKEN'] = 'x' * 64
images = Path('output/stac-pilot/sas-check')
profiles = {'landsat': 'landsat-tvi-false', 'sentinel-2': 'tvi-red'}
access.settings = dict(STAC_ENABLED=True, STAC_CAMPAIGNS=list(profiles), STAC_PROFILES=list(profiles.values()))

async def campaign(sensor):
    return dict(_id=sensor, imageType=sensor, imagerySource='stac', useDynamicMaps=True,
                initialYear=2024, finalYear=2024, visParams=[profiles[sensor]],
                stacVisualization='original' if sensor == 'landsat' else 'calibrated')

def cached(params, campaign_id):
    name = 'tvi-landsat-original.png' if campaign_id == 'landsat' else 'tvi-sentinel-calibrated.png'
    return service.Result((images / name).read_bytes(), time.time() + 60)

access.fetch_campaign = campaign
service.serve = cached
app = FastAPI()
app.include_router(layers.router, prefix='/api/layers')
with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    sock.listen()
    config = uvicorn.Config(app, ssl_keyfile=str(work/'key'), ssl_certfile=str(work/'cert'),
                            log_level='warning', access_log=False)
    config.load()
    (work/'port').write_text(str(sock.getsockname()[1]))
    uvicorn.Server(config).run(sockets=[sock])
PY
) &
pid=$!
for ((i=0;i<200;i++)); do
    [[ -s "$work/port" ]] && break
    kill -0 "$pid" 2>/dev/null || exit 1
    sleep .1
done
[[ -s "$work/port" ]] || exit 1
export NODE_EXTRA_CA_CERTS="$work/cert"
"${run[@]}" node - "$work" "${1:-}" <<'JS'
const fs = require('node:fs');
const https = require('node:https');
const app = require('express')();
const port = Number(fs.readFileSync(process.argv[2]+'/port','utf8'));
if (process.argv[3] === '--fixture') process.env.STAC_SERVICE_TOKEN = 'x'.repeat(64);
if (!/^[!-~]{32,}$/.test(process.env.STAC_SERVICE_TOKEN || '')) {
    console.error('O token deve ter pelo menos 32 caracteres ASCII visíveis, sem espaços.');
    process.exit(1);
}
delete process.env.TILES_STAC_SERVICE_TOKEN;
const baseUrl = 'https://127.0.0.1:'+port;
app.config = {tilesApi:{baseUrl}};
const profiles = {'landsat':'landsat-tvi-false','sentinel-2':'tvi-red'};
app.repository = {collections:{
    points:{findOne:async ({_id})=>({_id,campaign:_id,lat:-16.7,lon:-49.4})},
    campaign:{findOne:async ({_id})=>({_id,imageType:_id,initialYear:2024,finalYear:2024,
        useDynamicMaps:true,imagerySource:'stac',visParams:[profiles[_id]],
        stacVisualization:_id==='landsat'?'original':'calibrated'})}
}};
app.use((req,res,next)=>{req.session={admin:{superAdmin:true}};next()});
require('./routes/stacTiles')(app);
const server=app.listen(0,'127.0.0.1',async()=>{
    try {
        const status=await new Promise((resolve,reject)=>{
            https.get(baseUrl+'/api/layers/landsat/2971/4481/13?provider=stac&campaign_id=landsat',
                {headers:{Authorization:'Bearer invalid'}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject);
        });
        if(status!==401) throw Error('Recusa da credencial inválida falhou');
        console.log('Credencial inválida recusada com HTTP 401');
        for(const [sensor,profile] of Object.entries(profiles)){
            const layer=sensor==='landsat'?'landsat':'s2_harmonized';
            const response=await fetch('http://127.0.0.1:'+server.address().port+'/service/points/'+sensor+
                '/stac/'+layer+'/2971/4481/13?period=MONTH&month=8&year=2024&visparam='+profile);
            console.log(sensor, response.status, response.headers.get('content-type'));
            if(response.status!==200 || response.headers.get('content-type')!=='image/png') throw Error();
            await response.arrayBuffer();
        }
    } catch {
        console.error('Falha na verificação HTTPS do STAC.');
        process.exitCode=1;
    } finally {server.close();}
});
JS
