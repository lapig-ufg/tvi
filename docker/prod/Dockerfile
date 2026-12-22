FROM lapig/tvi@sha256:15d653bfd2d4be71148d429337eab890819810b8b1f7de1728fab609cf0726e3 AS reservations
COPY docker/prod/reservations.sh /tmp/reservations.sh
RUN sh /tmp/reservations.sh

FROM lapig/app_base:stable_1.4

# Clone app and npm install on server
ENV URL_TO_APPLICATION_GITHUB="https://github.com/lapig-ufg/tvi.git"
ENV BRANCH="master"

LABEL maintainer="Renato Gomes <renatogomessilverio@gmail.com> Rocha Jairo <devjairomr.gmail.com.br>"

RUN if [ -d "/APP/tvi" ]; then rm -Rf /APP/tvi; fi  && \
    cd /APP && git clone -b ${BRANCH} ${URL_TO_APPLICATION_GITHUB}

COPY --from=reservations /tmp/reservations /tmp/reservations
COPY docker/prod/merge-reservations.py /tmp/merge-reservations.py
RUN cd /APP/tvi && python3 /tmp/merge-reservations.py && \
    cd src/server && for file in app.js config.js controllers/*.js routes/*.js services/*.js; do node --check "$file" || exit 1; done

RUN pip install pyproj shapely

ADD ./src/server/bin/bbox.py /usr/bin/bbox
RUN chmod +x /usr/bin/bbox

ADD ./src/server/node_modules /APP/tvi/src/server/node_modules
RUN cd /APP/tvi/src/server && node -e "require('./services/legacyReservations'); require('./services/inspectionQuorum'); require('./routes/stacTiles'); require('./routes/stacPilot')"

# Remove o CMD anterior e combine a execução dos scripts no ENTRYPOINT
ENTRYPOINT ["/bin/bash", "-c", "/APP/monitor.sh"]