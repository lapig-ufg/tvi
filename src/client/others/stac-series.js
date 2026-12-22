'use strict';

Application.directive('stacSeries', function ($http, $timeout, $q) {
    return {
        restrict: 'E',
        scope: { pointId: '<', first: '<', last: '<' },
        template: `
          <div class="stac-series">
            <div role="status">
              <strong>{{ 'STAC.SOURCE' | i18n }} · {{ sensor }}</strong>
              <span ng-if="message">{{ message | i18n }}</span>
              <span ng-if="progress">{{ progress }} {{ 'STAC.MONTHS_DONE' | i18n }}</span>
              <span ng-if="missing">{{ 'STAC.MISSING' | i18n }} {{ missing }}</span>
              <button ng-if="failed" type="button" class="btn btn-default btn-sm"
                      ng-click="reload()">{{ 'STAC.RETRY' | i18n }}</button>
            </div>
            <div class="stac-plot" ng-show="hasData"></div>
          </div>`,
        link: function (scope, element) {
            const plot = element[0].querySelector('.stac-plot');
            let timer, cancel, generation = 0, previous;

            function stop() {
                generation++;
                if (timer) $timeout.cancel(timer);
                if (cancel) cancel.resolve();
                timer = cancel = null;
                previous = null;
                if (scope.hasData) Plotly.purge(plot);
                scope.hasData = false;
            }

            function draw(rows) {
                const traces = ['ndvi', 'ndwi'].map(function (name, i) {
                    const points = rows.filter(row => Number.isFinite(row[name]));
                    return {
                        name: name.toUpperCase(), type: 'scatter', mode: 'markers',
                        x: points.map(row => row.time), y: points.map(row => row[name]),
                        marker: { color: i ? '#1665ac' : '#147952', size: 6 }
                    };
                });
                scope.hasData = traces.some(trace => trace.x.length);
                if (scope.hasData) {
                    plot.style.display = 'block';
                    Plotly.newPlot(plot, traces, {
                        height: 360, margin: { l: 46, r: 16, t: 20, b: 42 },
                        xaxis: { type: 'date' }, yaxis: { range: [-1, 1], fixedrange: true },
                        legend: { orientation: 'h' }
                    }, { displayModeBar: false, responsive: true });
                    scope.$evalAsync(function () {
                        if (scope.hasData && plot.offsetWidth) Plotly.Plots.resize(plot);
                    });
                }
            }

            function request(id) {
                if (id !== generation) return;
                cancel = $q.defer();
                const path = '/service/points/' + encodeURIComponent(scope.pointId) + '/stac/series';
                $http.get(path, { params: { first: scope.first, last: scope.last }, timeout: cancel.promise })
                    .then(function (response) {
                        if (id !== generation) return;
                        const data = response.data;
                        if (data.source !== 'microsoft' || !Array.isArray(data.rows)) throw new Error('STAC');
                        scope.sensor = data.layer === 'landsat' ? 'Landsat' : 'Sentinel-2';
                        scope.progress = data.completed + '/' + data.months;
                        scope.missing = data.missing;
                        const revision = JSON.stringify(data.rows);
                        if (previous !== revision) {
                            draw(data.rows);
                            previous = revision;
                        }
                        scope.message = data.retryAfter ? 'STAC.PROCESSING' : (scope.hasData ? '' : 'STAC.SERIES_EMPTY');
                        if (data.retryAfter) timer = $timeout(() => request(id), Math.max(5, data.retryAfter) * 1000);
                    }).catch(function () {
                        if (id !== generation) return;
                        scope.failed = true;
                        scope.message = 'STAC.SERIES_ERROR';
                    });
            }

            scope.reload = function () {
                stop();
                scope.progress = scope.sensor = '';
                scope.missing = 0;
                scope.failed = false;
                scope.message = 'STAC.PROCESSING';
                if (scope.pointId && scope.first && scope.last && scope.first <= scope.last) request(generation);
            };
            scope.$watchGroup(['pointId', 'first', 'last'], scope.reload);
            scope.$on('$destroy', stop);
        }
    };
});
