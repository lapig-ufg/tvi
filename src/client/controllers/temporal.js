'uses trict';

Application.controller('temporalController', function ($rootScope, $scope, $location, $interval, $window, requester, fakeRequester, util, $uibModal, i18nService, $timeout, NotificationDialog, waybackGridService, sampleMarkerService, bdcImageryService) {
    var bdcGrid = bdcImageryService.bindGrid($scope, false);

    $scope.pointLoaded = false;
    $scope.showChartsLandsat = false;
    $scope.showChartsLandsatNdwi = false;
    $scope.showChartsModisNdwi = false;
    $scope.planetMosaics = [];
    $scope.sentinelMosaics   = [];
    
    // Variáveis para controle dos gráficos
    $scope.showTimeseriesCharts = false;
    $scope.chartFilterStartYear = 1985;
    $scope.chartFilterEndYear = new Date().getFullYear();
    
    // Estados para lazy loading
    
    // Declarar as funções de gráfico no escopo principal
    var createModisChart, createLandsatChart, createLandsatNdwiChart, createModisNdwiChart;
    
    // Valores padrão para as configurações de visualização
    $scope.showTimeseries = true;
    $scope.showPointInfo = true;
    $scope.useDynamicMaps = false; // Default to inspection-map
    $scope.isWayback = false;
    $scope.waybackGridLoading = false;
    $scope.wmsEnabled = false;
    $scope.wmsConfig = null;
    $scope.wmsPeriod = 'BOTH';
    
    // Inicializar visparam do Landsat
    $scope.landsatVisparam = localStorage.getItem('landsatVisparam') || 'landsat-tvi-false';
    $scope.landsatCapabilities = [];
    $scope.landsatVisparams = [];
    $scope.landsatVisparamDetails = [];
    
    // Inicializar visparam do Sentinel
    $scope.sentinelVisparam = localStorage.getItem('sentinelVisparam') || 'tvi-green';
    $scope.sentinelCapabilities = [];
    $scope.sentinelVisparams = [];
    $scope.sentinelVisparamDetails = [];
    
    // Variáveis para visparams da campanha
    $scope.campaignSentinelVisParams = [];
    $scope.defaultCampaignSentinelVisParam = null;
    
    // Função para atualizar o visparam do Landsat e propagar para todos os mapas
    $scope.updateLandsatVisparam = function() {
        localStorage.setItem('landsatVisparam', $scope.landsatVisparam);
        // Atualizar o default da campanha na memória
        if ($scope.config) {
            $scope.config.defaultVisParam = $scope.landsatVisparam;
        }
        // Broadcast para todas as diretivas landsat-map atualizarem
        $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
    };
    
    // Função para atualizar o visparam do Sentinel e propagar para todos os mapas
    $scope.updateSentinelVisparam = function() {
        localStorage.setItem('sentinelVisparam', $scope.sentinelVisparam);
        // Atualizar o default da campanha na memória
        if ($scope.config) {
            $scope.config.defaultVisParam = $scope.sentinelVisparam;
        }
        // Broadcast para todas as diretivas sentinel-map atualizarem
        $scope.$broadcast('sentinelVisparamChanged', $scope.sentinelVisparam);
    };
    
    // Cache para visparams disponíveis
    $scope.availableVisParams = [];
    $scope.availableSentinelVisParams = [];
    
    // Função para obter visparams disponíveis da campanha
    $scope.getAvailableVisParams = function() {
        // Se não há campaignVisParams, retornar vazio
        if (!$scope.campaignVisParams || $scope.campaignVisParams.length === 0) {
            return [];
        }
        
        // Se temos detalhes dos visparams, retornar com display names
        if ($scope.landsatVisparamDetails && $scope.landsatVisparamDetails.length > 0) {
            return $scope.landsatVisparamDetails.filter(function(vp) {
                return $scope.campaignVisParams.includes(vp.name);
            });
        }
        
        // Fallback: criar objetos básicos com nomes amigáveis
        return $scope.campaignVisParams.map(function(vp) {
            // Mapeamento manual dos nomes conhecidos
            var displayNames = {
                'landsat-tvi-true': i18nService.translate('SUPERVISOR.MAP.NATURAL_COLOR'),
                'landsat-tvi-false': i18nService.translate('SUPERVISOR.MAP.FALSE_COLOR'),
                'landsat-tvi-agri': i18nService.translate('SUPERVISOR.MAP.AGRICULTURE'),
                'landsat-tvi-red': i18nService.translate('VIS_PARAMS.TVI_RED')
            };
            
            return {
                name: vp,
                display_name: displayNames[vp] || vp
            };
        });
    };
    
    // Função para atualizar cache de visparams
    $scope.updateVisParamsCache = function() {
        $scope.availableVisParams = $scope.getAvailableVisParams();
    };
    
    // Função para obter visparams disponíveis do Sentinel da campanha
    $scope.getAvailableSentinelVisParams = function() {
        // Se não há campaignSentinelVisParams, retornar vazio
        if (!$scope.campaignSentinelVisParams || $scope.campaignSentinelVisParams.length === 0) {
            return [];
        }
        
        // Se temos detalhes dos visparams, retornar com display names
        if ($scope.sentinelVisparamDetails && $scope.sentinelVisparamDetails.length > 0) {
            return $scope.sentinelVisparamDetails.filter(function(vp) {
                return $scope.campaignSentinelVisParams.includes(vp.name);
            });
        }
        
        // Fallback: criar objetos básicos com nomes amigáveis
        return $scope.campaignSentinelVisParams.map(function(vp) {
            // Mapeamento manual dos nomes conhecidos
            var displayNames = {
                'tvi-green': 'TVI Green',
                'tvi-red': i18nService.translate('VIS_PARAMS.TVI_RED'),
                'rgb': i18nService.translate('SUPERVISOR.MAP.NATURAL_COLOR'),
                'false-color': i18nService.translate('SUPERVISOR.MAP.FALSE_COLOR')
            };
            
            return {
                name: vp,
                display_name: displayNames[vp] || vp
            };
        });
    };
    
    // Função para atualizar cache de visparams do Sentinel
    $scope.updateSentinelVisParamsCache = function() {
        $scope.availableSentinelVisParams = $scope.getAvailableSentinelVisParams();
    };
    
    // Função para atualizar visparams disponíveis quando ambos os dados estiverem prontos
    $scope.updateAvailableVisParams = function() {
        // Forçar atualização da view quando ambos dados estão disponíveis
        if (($scope.campaignVisParams && $scope.landsatVisparamDetails) || 
            ($scope.campaignSentinelVisParams && $scope.sentinelVisparamDetails)) {
            $scope.$evalAsync();
        }
    };

    // Função para determinar a classe CSS do mapa individual baseado no número de mapas
    $scope.getMapBoxClass = function(mapCount) {
        if (mapCount === 1) {
            return 'col-xs-12 col-sm-12 col-md-12 col-lg-12 ee-mapbox';
        } else if (mapCount === 2) {
            return 'col-xs-12 col-sm-12 col-md-6 col-lg-6 ee-mapbox';
        } else if (mapCount === 3) {
            return 'col-xs-12 col-sm-12 col-md-4 col-lg-4 ee-mapbox';
        } else {
            return 'col-xs-12 col-sm-6 col-md-3 col-lg-3 ee-mapbox';
        }
    };

    // Função para alternar exibição dos gráficos
    $scope.toggleTimeseriesCharts = function() {
        $scope.showTimeseriesCharts = !$scope.showTimeseriesCharts;
        
        // Se estiver mostrando os gráficos e ainda não foram carregados, carregá-los
        if ($scope.showTimeseriesCharts && $scope.point && !$scope.isChaco && !$scope.config.stac) {
            createModisChart();
            if (createModisNdwiChart) createModisNdwiChart();
            createLandsatChart();
            if (createLandsatNdwiChart) createLandsatNdwiChart();
        }
    };

    // Função para atualizar o filtro de período dos gráficos
    $scope.updateChartFilter = function() {
        if ($scope.config.stac) {
            if (Number.isInteger($scope.chartFilterStartYear) && Number.isInteger($scope.chartFilterEndYear) &&
                $scope.chartFilterStartYear >= $scope.config.initialYear && $scope.chartFilterEndYear <= $scope.config.finalYear &&
                $scope.chartFilterStartYear <= $scope.chartFilterEndYear) {
                $scope.seriesRange = { first: $scope.chartFilterStartYear, last: $scope.chartFilterEndYear };
            } else {
                NotificationDialog.warning(i18nService.translate('ALERTS.INVALID_DATE_RANGE'));
            }
            return;
        }
        // Validar os anos
        if ($scope.chartFilterStartYear && $scope.chartFilterEndYear &&
            $scope.chartFilterStartYear <= $scope.chartFilterEndYear) {

            // Recriar os gráficos com o novo filtro
            if ($scope.showTimeseriesCharts && $scope.point && !$scope.isChaco && !$scope.config.stac) {
                createModisChart();
                if (createModisNdwiChart) createModisNdwiChart();
                createLandsatChart();
                if (createLandsatNdwiChart) createLandsatNdwiChart();
            }
        } else {
            NotificationDialog.warning(i18nService.translate('ALERTS.INVALID_DATE_RANGE'));
        }
    };

    util.waitUserData(function () {
        $scope.size = 3;
        $scope.onSubmission = false;
        $scope.period = 'DRY';
        $scope.periodo = i18nService.translate('PERIODS.DRY');
        $scope.pointEnabled = true;
        $scope.config = {
            initialYear: $rootScope.user.campaign.initialYear,
            finalYear: $rootScope.user.campaign.finalYear,
            zoomLevel: $rootScope.user.campaign.zoomLevel || 13,
            sampleMarker: sampleMarkerService.core.normalize($rootScope.user.campaign.sampleMarker),
            propertyDisplay: PointPropertyDisplayCore.normalize($rootScope.user.campaign.propertyDisplay),
            landUse: $rootScope.user.campaign.landUse,
            // Classe inicial padrão da primeira caixa (TKT-000005).
            // Vazio mantém comportamento anterior (sem pré-seleção).
            defaultLandUse: $rootScope.user.campaign.defaultLandUse || ''
        }

        $scope.isChaco = ($rootScope.user.campaign._id.indexOf('chaco') != -1);
        $scope.isRaisg = ($rootScope.user.campaign._id.indexOf('samples') != -1 || $rootScope.user.campaign._id.indexOf('raisg') != -1);
        $scope.isSentinel = $rootScope.user.campaign.hasOwnProperty('image') && $rootScope.user.campaign['image'] === 'sentinel-2-l2a'
        // F1: isWayback precisa estar correto ANTES do primeiro loadPoint ->
        // initFormViewVariables (síncrono). loadCampaignConfig só resolve
        // depois, via callback assíncrono — setar a flag apenas lá deixava o
        // form/grade do 1º ponto da sessão renderizar em modo legado por uma
        // volta de digest, produzindo TypeError em waybackOptionDates[$index]
        // e em maps[maps.length-1].date. $rootScope.user.campaign já é o
        // documento completo da campanha nesta altura (login.js sobrescreve
        // com o doc do banco), então dá para decidir de forma síncrona aqui,
        // análogo a isSentinel acima. loadCampaignConfig mantém a atribuição
        // como refresh autoritativo (campanha pode ter sido reconfigurada).
        $scope.isWayback = !!($rootScope.user && $rootScope.user.campaign && $rootScope.user.campaign.imageType === 'wayback');
        $scope.isDisabled = true;

        $scope.isObjectEmpty = function (obj) {

            keyCounts = 0;
            for (key in obj) {
                keyCounts += 1;
            }

            return keyCounts === 0;
        }

        $scope.formPlus = function () {
            var prevIndex = $scope.answers.length - 1;
            var initialYear = $scope.answers[prevIndex].finalYear + 1

            if ($scope.answers[prevIndex].finalYear == $scope.config.finalYear)
                return;

            var finalYear = $scope.config.finalYear;

            generateOptionYears(initialYear, finalYear);

            // Classe inicial da caixa subsequente (TKT-000005):
            // 1) usa defaultLandUse da campanha, se definido;
            // 2) cai para o primeiro item de landUse (antes era o índice 1, posicional/frágil);
            // 3) por fim, string vazia para forçar o inspetor a escolher.
            var defaultLU = ($scope.config && $scope.config.defaultLandUse) || '';
            var nextLandUse = defaultLU
                || ($scope.config.landUse && $scope.config.landUse[0])
                || '';

            $scope.answers.push(
                {
                    initialYear: initialYear,
                    finalYear: finalYear,
                    landUse: nextLandUse,
                    pixelBorder: false
                }
            )

            // TKT-000004: após o digest, rolar a sidebar até a última caixa
            // adicionada para que fique visível sem exigir scroll manual.
            $timeout(function () {
                var forms = document.querySelectorAll('.form-lulc-panel .form-temporal');
                if (forms && forms.length > 0) {
                    var lastForm = forms[forms.length - 1];
                    if (lastForm && typeof lastForm.scrollIntoView === 'function') {
                        lastForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }
                }
            }, 0);
        }

        $scope.formSubtraction = function () {
            if ($scope.answers.length >= 1) {
                $scope.answers.splice(-1, 1);
                $scope.optionYears.splice(-1, 1);
            }
        }

        // Consolidação por data (equivalente Wayback de formPlus/formSubtraction):
        // ajustar a data final da caixa corrente cria a caixa seguinte cobrindo o
        // restante da série.
        $scope.waybackFormPlus = function () {
            var prevIndex = $scope.answers.length - 1;
            var prev = $scope.answers[prevIndex];
            var lastDate = $scope.maps.length ? $scope.maps[$scope.maps.length - 1].date : null;
            if (!lastDate || prev.finalDate === lastDate) return;

            var nextEntries = waybackGridService.core.optionEntries($scope.maps, prev.finalDate)
                .filter(function (e) { return e.value > prev.finalDate; });
            if (!nextEntries.length) return;

            $scope.waybackOptionDates.push(nextEntries);
            var defaultLU = ($scope.config && $scope.config.defaultLandUse) || '';
            $scope.answers.push({
                initialDate: nextEntries[0].value,
                finalDate: lastDate,
                landUse: defaultLU || ($scope.config.landUse && $scope.config.landUse[0]) || '',
                pixelBorder: false
            });
        };

        $scope.waybackFormSubtraction = function () {
            if ($scope.answers.length > 1) {
                $scope.answers.splice(-1, 1);
                $scope.waybackOptionDates.splice(-1, 1);
                var last = $scope.answers[$scope.answers.length - 1];
                last.finalDate = $scope.maps[$scope.maps.length - 1].date;
            }
        };

        // ---------------------------------------------------------------
        // TKT-000011: registro de dúvidas pelo intérprete
        // ---------------------------------------------------------------
        $scope.pointDoubt = null;

        // Abre o modal de registro de dúvida. Envia ao backend via
        // POST /service/points/:id/doubt e, em caso de sucesso, atualiza
        // `pointDoubt` para exibir o badge "Dúvida registrada".
        $scope.openDoubtModal = function () {
            if (!$scope.point || !$scope.point._id) {
                return;
            }

            var years = [];
            if ($scope.config && $scope.config.initialYear && $scope.config.finalYear) {
                for (var y = $scope.config.initialYear; y <= $scope.config.finalYear; y++) {
                    years.push(y);
                }
            }

            var modalInstance = $uibModal.open({
                templateUrl: 'views/doubt-register-modal.tpl.html',
                controller: 'DoubtRegisterModalController',
                size: 'md',
                backdrop: 'static',
                resolve: {
                    pointId: function () { return $scope.point._id; },
                    campaignId: function () {
                        return $rootScope.user && $rootScope.user.campaign ? $rootScope.user.campaign._id : null;
                    },
                    years: function () { return years; }
                }
            });

            modalInstance.result.then(function (result) {
                if (result && result.doubt) {
                    $scope.pointDoubt = result.doubt;
                    NotificationDialog.success(i18nService.translate('DOUBT.REGISTER_SUCCESS'));
                }
            }, function () { /* dismiss: nada a fazer */ });
        };

        function buildFormPoint() {
            if ($scope.isWayback) {
                var entries = waybackGridService.core.expandAnswersToForm($scope.answers, $scope.maps);
                for (var w = 0; w < entries.length; w++) {
                    if (!entries[w].landUse) {
                        NotificationDialog.error(i18nService.translate('TEMPORAL.FORM.VALIDATION_ERROR'));
                        return null;
                    }
                }
                if (!entries.length) return null;
                return {
                    _id: $scope.point._id,
                    inspection: { counter: $scope.counter, form: entries }
                };
            }
            for (var i = 0; i < $scope.answers.length; i++) {
                if (!$scope.answers[i].landUse || $scope.answers[i].landUse === '') {
                    NotificationDialog.error(i18nService.translate('TEMPORAL.FORM.VALIDATION_ERROR'));
                    return null;
                }
            }
            return {
                _id: $scope.point._id,
                inspection: {
                    counter: $scope.counter,
                    form: $scope.answers
                }
            };
        }

        function postPoint(formPoint, onSuccess, onPointConflict) {
            if ($scope.isBdc) formPoint.inspection.bdcSelections = $scope.bdc.references.slice();
            $scope.onSubmission = true;
            $scope.showloading = true;

            var cb = function (data) {
                if (data && data.success) {
                    onSuccess();
                } else {
                    // Backend respondeu 2xx mas indicou falha lógica.
                    $scope.showloading = false;
                    $scope.onSubmission = false;
                }
            };
            // Sem este handler, qualquer 4xx/5xx do backend (e.g. 409
            // DUPLICATE_INSPECTOR / POINT_ALREADY_FULL vindos de
            // pointsService.appendInspection) seria silenciosamente engolido
            // e o botão ficaria eternamente travado em onSubmission=true.
            cb.error = function (err) {
                $scope.showloading = false;
                $scope.onSubmission = false;
                var msg = (err && err.error) ||
                          i18nService.translate('TEMPORAL.FORM.SUBMIT_ERROR');
                NotificationDialog.error(msg);
                // 409 de conflito de ponto (outro inspetor completou a última
                // vaga, ou inspeção duplicada): o ponto atual está perdido
                // para este usuário — segui-lo preso aqui exigia recarregar a
                // página (incidente Peru region4, 2026-06). Após o aviso, o
                // chamador decide o destino (próximo ponto ou logoff).
                // Demais erros (validação, 5xx) preservam o formulário
                // preenchido e permanecem no ponto.
                var code = err && err.code;
                if ((code === 'POINT_ALREADY_FULL' || code === 'DUPLICATE_INSPECTOR') && onPointConflict) {
                    onPointConflict();
                }
            };
            requester._post('points/update-point', {"point": formPoint}, cb);
        }

        $scope.submitForm = function () {
            var formPoint = buildFormPoint();
            if (!formPoint) return;
            var goToNextPoint = function () {
                requester._get('points/next-point', loadPoint);
            };
            postPoint(formPoint, goToNextPoint, goToNextPoint);
        };

        // TKT: botão "Enviar e Sair" — salva o ponto atual e faz logoff direto,
        // sem chamar next-point. Evita que o intérprete que quer encerrar a
        // sessão deixe um ponto novo com underInspection > 0 órfão.
        $scope.submitFormAndExit = function () {
            var formPoint = buildFormPoint();
            if (!formPoint) return;
            var doLogoff = function () {
                requester._get('login/logoff', function () {
                    $scope.data = undefined;
                    $rootScope.user = undefined;
                    $location.path('login');
                });
            };
            // Em conflito 409 a intenção do usuário era sair — o ponto já foi
            // completado por outro inspetor; encerra a sessão mesmo assim.
            postPoint(formPoint, doLogoff, doLogoff);
        };

        // Debounce de changePeriod para evitar que cliques rápidos encadeados
        // disparem o ciclo destroy/create das diretivas wms-map dentro da
        // janela de cleanup, o que expõe race conditions (TKT-000030).
        var changePeriodTimer = null;
        $scope.changePeriod = function (season, keepMonth) {
            if (changePeriodTimer) {
                $timeout.cancel(changePeriodTimer);
            }
            if (season === $scope.period) {
                if (!keepMonth && $scope.config.stac) $scope.config.stac.month = null;
                return;
            }
            changePeriodTimer = $timeout(function () {
                changePeriodTimer = null;
                if (season && $scope.config.stac) $scope.config.stac.month = null;
                var newPeriod = season || ($scope.period === 'DRY' ? 'WET' : 'DRY');
                var scrollPosition = window.pageYOffset || document.documentElement.scrollTop;

                $scope.period = newPeriod;
                $scope.periodo = ($scope.period == 'DRY') ? i18nService.translate('PERIODS.DRY') : i18nService.translate('PERIODS.WET');

                generateMaps();

                // Propagar visparam para os mapas recém-criados
                if (!$scope.isSentinel && $scope.landsatVisparam) {
                    $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
                } else if ($scope.isSentinel && $scope.sentinelVisparam) {
                    $scope.$broadcast('sentinelVisparamChanged', $scope.sentinelVisparam);
                }

                // Restaurar posição do scroll após o digest
                $timeout(function() {
                    window.scrollTo(0, scrollPosition);
                }, 0);
            }, 400);
        }

        $scope.reloadMaps = function() {
            var scrollPosition = window.pageYOffset || document.documentElement.scrollTop;

            generateMaps();

            if (!$scope.isSentinel && $scope.landsatVisparam) {
                $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
            } else if ($scope.isSentinel && $scope.sentinelVisparam) {
                $scope.$broadcast('sentinelVisparamChanged', $scope.sentinelVisparam);
            }

            $timeout(function() {
                window.scrollTo(0, scrollPosition);
            }, 0);
        };

        const generateOptionYears = function (initialYear, finalYear) {
            var options = [];
            for (var year = initialYear; year <= finalYear; year++) {
                options.push(year);
            }
            $scope.optionYears.push(options);
        }

        const getDateImages = function () {
            date = []
            for (var i = 0; i < $scope.maps.length; i++) {
                date.push(new Date($scope.maps[i].date));
            }
            return date;
        }

        createModisChart = function () {
            Plotly.purge('NDVI');

            requester._get(`timeseries/modis`, {
                "lon": $scope.point.lon,
                "lat": $scope.point.lat
            }, function (data) {
                if (data && data.length > 0) {
                    $scope.showCharts = true;

                    var d3 = Plotly.d3;
                    var gd3 = d3.select('#NDVI');
                    var gd = gd3.node();

                    var layout = {
                        height: 400,
                        legend: {
                            xanchor: "center",
                            yanchor: "top",
                            orientation: "h",
                            y: 1.2,
                            x: 0.5
                        },
                        xaxis: {
                            tickmode: 'auto',
                            nticks: 19,
                            fixedrange: true,
                            gridcolor: '#828282',
                            gridwidth: 1
                        },
                        yaxis: {
                            title: 'NDVI',
                            fixedrange: true
                        },
                        yaxis2: {
                            title: i18nService.translate('TEMPORAL.CHARTS.PRECIPITATION') + ' (mm)',
                            overlaying: "y",
                            side: "right",
                            fixedrange: true
                        }
                    };

                    Plotly.newPlot(gd, data, layout, {displayModeBar: false, scrollZoom: false});

                    window.onresize = function () {
                        Plotly.Plots.resize(gd);
                    };
                } else {
                    $scope.showCharts = false;
                }
            });
        }

        createLandsatChart = function () {
            Plotly.purge('LANDSAT');

            requester._get(`timeseries/landsat/ndvi`, {
                "lon": $scope.point.lon,
                "lat": $scope.point.lat
            }, function (data) {
                if (data && data.length > 0) {
                    // Aplicar filtro de período se definido
                    let filteredData = [];
                    if ($scope.chartFilterStartYear && $scope.chartFilterEndYear) {
                        for (let i = 0; i < data.length; i++) {
                            let trace = Object.assign({}, data[i]);
                            let filteredX = [];
                            let filteredY = [];

                            for (let j = 0; j < data[i].x.length; j++) {
                                let year = new Date(data[i].x[j]).getFullYear();
                                if (year >= $scope.chartFilterStartYear && year <= $scope.chartFilterEndYear) {
                                    filteredX.push(data[i].x[j]);
                                    filteredY.push(data[i].y[j]);
                                }
                            }

                            trace.x = filteredX;
                            trace.y = filteredY;
                            filteredData.push(trace);
                        }
                    } else {
                        filteredData = data;
                    }

                    $scope.showChartsLandsat = filteredData[0].x.length > 0;

                    if ($scope.showChartsLandsat) {
                        let d3 = Plotly.d3;
                        let gd3 = d3.select('#LANDSAT');
                        let gd = gd3.node();

                    let layout = {
                        height: 400,
                        legend: {
                            xanchor: "center",
                            yanchor: "top",
                            orientation: "h",
                            y: 1.2,
                            x: 0.5
                        },
                        xaxis: {
                            tickmode: 'auto',
                            nticks: 19,
                            fixedrange: true,
                            gridcolor: '#828282',
                            gridwidth: 1
                        },
                        yaxis: {
                            title: 'NDVI',
                            fixedrange: true
                        },
                        yaxis2: {
                            title: i18nService.translate('TEMPORAL.CHARTS.PRECIPITATION') + ' (mm)',
                            overlaying: "y",
                            side: "right",
                            fixedrange: true
                        }
                    };

                        Plotly.newPlot(gd, filteredData, layout, { displayModeBar: false, scrollZoom: false });
                        Plotly.Plots.resize(gd);

                        window.onresize = function () {
                            Plotly.Plots.resize(gd);
                        };
                    }
                }
            });
        };

        createLandsatNdwiChart = function () {
            Plotly.purge('LANDSAT_NDWI');

            requester._get(`timeseries/landsat/ndwi`, {
                "lon": $scope.point.lon,
                "lat": $scope.point.lat
            }, function (data) {
                if (data && data.length > 0) {
                    $scope.showChartsLandsatNdwi = true;

                    let d3 = Plotly.d3;
                    let gd3 = d3.select('#LANDSAT_NDWI');
                    let gd = gd3.node();

                    let layout = {
                        height: 400,
                        legend: {
                            xanchor: "center",
                            yanchor: "top",
                            orientation: "h",
                            y: 1.2,
                            x: 0.5
                        },
                        xaxis: {
                            tickmode: 'auto',
                            nticks: 19,
                            fixedrange: true,
                            gridcolor: '#828282',
                            gridwidth: 1
                        },
                        yaxis: {
                            title: 'NDWI',
                            fixedrange: true
                        },
                        yaxis2: {
                            title: i18nService.translate('TEMPORAL.CHARTS.PRECIPITATION') + ' (mm)',
                            overlaying: "y",
                            side: "right",
                            fixedrange: true
                        }
                    };

                    Plotly.newPlot(gd, data, layout, { displayModeBar: false, scrollZoom: false });
                    Plotly.Plots.resize(gd);

                    window.onresize = function () {
                        Plotly.Plots.resize(gd);
                    };
                } else {
                    $scope.showChartsLandsatNdwi = false;
                }
            });
        };

        createModisNdwiChart = function () {
            Plotly.purge('MODIS_NDWI');

            requester._get(`timeseries/modis/ndwi`, {
                "lon": $scope.point.lon,
                "lat": $scope.point.lat
            }, function (data) {
                if (data && data.length > 0) {
                    $scope.showChartsModisNdwi = true;

                    let d3 = Plotly.d3;
                    let gd3 = d3.select('#MODIS_NDWI');
                    let gd = gd3.node();

                    let layout = {
                        height: 400,
                        legend: {
                            xanchor: "center",
                            yanchor: "top",
                            orientation: "h",
                            y: 1.2,
                            x: 0.5
                        },
                        xaxis: {
                            tickmode: 'auto',
                            nticks: 19,
                            fixedrange: true,
                            gridcolor: '#828282',
                            gridwidth: 1
                        },
                        yaxis: {
                            title: 'NDWI',
                            fixedrange: true
                        },
                        yaxis2: {
                            title: i18nService.translate('TEMPORAL.CHARTS.PRECIPITATION') + ' (mm)',
                            overlaying: "y",
                            side: "right",
                            fixedrange: true
                        }
                    };

                    Plotly.newPlot(gd, data, layout, { displayModeBar: false, scrollZoom: false });

                    window.onresize = function () {
                        Plotly.Plots.resize(gd);
                    };
                } else {
                    $scope.showChartsModisNdwi = false;
                }
            });
        };

        // Função helper para determinar o sensor Landsat baseado no ano usando collections
        const getLandsatSensor = function(year) {
            // Se não temos capabilities do Landsat ou collections, usar lógica padrão
            if (!$scope.landsatCapabilities || !$scope.landsatCapabilities[0] || !$scope.landsatCapabilities[0].collections) {
                // Lógica padrão (legado)
                if (year > 2012) {
                    return 'L8';
                } else if (year > 2011) {
                    return 'L7';
                } else if (year > 2003 || year < 2000) {
                    return 'L5';
                }
                return 'L7';
            }
            
            // Usar collections para determinar o sensor
            const collections = $scope.landsatCapabilities[0].collections;
            for (const collectionId in collections) {
                const collection = collections[collectionId];
                if (collection.year_range && year >= collection.year_range[0] && year <= collection.year_range[1]) {
                    // Mapear sensor para formato usado no código
                    switch (collection.sensor) {
                        case 'TM':
                            return 'L5';
                        case 'ETM+':
                            return 'L7';
                        case 'OLI':
                            return 'L8';
                        case 'OLI-2':
                            return 'L9';
                        default:
                            return 'L8'; // Padrão
                    }
                }
            }
            
            // Se não encontrar, usar lógica padrão
            if (year > 2012) {
                return 'L8';
            } else if (year > 2011) {
                return 'L7';
            } else if (year > 2003 || year < 2000) {
                return 'L5';
            }
            return 'L7';
        };

        // Grade Wayback: substitui o laço fixo por ano pela série de releases
        // pré-computada no ponto (point.waybackImages, gravado pelo sync job).
        const generateWaybackMaps = function () {
            $scope.maps = [];
            $scope.waybackGridLoading = true;
            waybackGridService.getReleasesIndex().then(function (releasesIndex) {
                $scope.maps = waybackGridService.core.buildGrid($scope.point, $scope.config, releasesIndex);

                // F2: "Recarregar mapas" (reloadMaps -> generateMaps) chama
                // esta função para o MESMO ponto. O grid não muda entre
                // reloads (waybackImages é estático no ponto e o índice de
                // releases é cacheado pelo serviço), então reconstruir
                // answers/waybackOptionDates aqui apagaria silenciosamente o
                // que o inspetor já preencheu. Só reconstrói quando não há
                // respostas wayback válidas em andamento; ponto novo sempre
                // zera answers antes, em initFormViewVariables (ramo wayback).
                var preserve = $scope.answers.length > 0 && $scope.answers[0].hasOwnProperty('initialDate');
                if (!preserve) {
                    $scope.answers = waybackGridService.core.buildInitialAnswers(
                        $scope.maps, ($scope.config && $scope.config.defaultLandUse) || '');
                    $scope.waybackOptionDates = [waybackGridService.core.optionEntries($scope.maps, null)];
                }
                $scope.waybackGridLoading = false;
            }).catch(function () {
                // Falha de rede ao buscar o índice de releases: zera o
                // loading para o aviso TEMPORAL.MAP.WAYBACK_NO_IMAGES
                // aparecer (maps permanece [] do reset acima) em vez de
                // deixar a grade travada em "carregando" para sempre.
                $scope.waybackGridLoading = false;
            });
        };

        const generateMaps = function () {
            if ($scope.isBdc) {
                $scope.maps = $scope.buildBdcMaps();
                $scope.useWmsForCurrentPeriod = false;
                return;
            }
            if ($scope.isWayback) {
                generateWaybackMaps();
                return;
            }
            $scope.maps = [];

            var tmsIdList = [];

            $scope.tmsIdListWet = [];
            $scope.tmsIdListDry = [];
            
            // Determinar se deve usar WMS para este período
            $scope.useWmsForCurrentPeriod = false;
            
            console.log('=== GENERATE MAPS ===');
            console.log('Período atual:', $scope.period);
            console.log('WMS habilitado:', $scope.wmsEnabled);
            console.log('WMS período config:', $scope.wmsPeriod);
            
            if ($scope.wmsEnabled) {
                if ($scope.wmsPeriod === 'BOTH') {
                    $scope.useWmsForCurrentPeriod = true;
                    console.log('DECISÃO: Usando WMS para período', $scope.period, '(wmsPeriod=BOTH)');
                } else if ($scope.wmsPeriod === $scope.period) {
                    $scope.useWmsForCurrentPeriod = true;
                    console.log('DECISÃO: Usando WMS para período', $scope.period, '(wmsPeriod=' + $scope.wmsPeriod + ')');
                } else {
                    $scope.useWmsForCurrentPeriod = false;
                    console.log('DECISÃO: Usando', $scope.isSentinel ? 'Sentinel' : 'Landsat', 'para período', $scope.period, '(wmsPeriod=' + $scope.wmsPeriod + ')');
                }
            } else {
                console.log('DECISÃO: WMS desabilitado, usando', $scope.isSentinel ? 'Sentinel' : 'Landsat');
            }
            
            console.log('useWmsForCurrentPeriod:', $scope.useWmsForCurrentPeriod);

            for (var year = $scope.config.initialYear; year <= $scope.config.finalYear; year++) {
                sattelite = getLandsatSensor(year);

                tmsId = sattelite + '_' + year + '_' + $scope.period;
                tmsIdDry = sattelite + '_' + year + '_DRY';
                tmsIdWet = sattelite + '_' + year + '_WET';

                $scope.tmsIdListDry.push(tmsIdDry)
                $scope.tmsIdListWet.push(tmsIdWet)

                var host = location.host;
                var url = "http://" + host + '/image/' + tmsId + '/' + $scope.point._id + "?campaign=" + $rootScope.user.campaign._id;

                let date =  ($scope.point.dates[tmsId]) ? $scope.point.dates[tmsId] : '00/00/' + year;
                if( $scope.point.hasOwnProperty('images')){
                    const image = $scope.point['images'].find(img => img.image_index === tmsId)
                    date = image.datetime
                }

                const mapIndex = $scope.maps.length;
                $scope.maps.push({
                    date: date,
                    year: year,
                    url: url,
                    bounds: $scope.point.bounds,
                    index: mapIndex
                });
                
            }
        }


        $scope.getKml = function () {
            var lon = $scope.point.lon;
            var lat = $scope.point.lat;
            var county = $scope.point.county;
            var url = window.location.origin + window.location.pathname
            $window.open(url + "service/kml?longitude=" + lon + "&latitude=" + lat + "&county=" + county);
        }

        const initCounter = function () {
            $scope.counter = 0;
            $interval(function () {
                $scope.counter = $scope.counter + 1;
            }, 1000);
        }

        const initFormViewVariables = function () {
            if ($scope.isWayback) {
                // Wayback: answers é montado por generateWaybackMaps (depende da
                // grade, que é assíncrona). Aqui apenas zera o estado.
                $scope.answers = [];
                $scope.waybackOptionDates = [];
                return;
            }
            $scope.optionYears = [];

            // A primeira caixa cobre o intervalo completo da campanha
            // (initialYear → finalYear). Quando não há transição de classe, o
            // inspector submete direto; havendo transição, ajusta o ano final
            // e formPlus() cria a caixa seguinte.
            // TKT-000005: quando a campanha define defaultLandUse, pré-preenche
            // a classe inicial; caso contrário, mantém vazio (obriga seleção).
            var firstLandUse = ($scope.config && $scope.config.defaultLandUse) || '';

            $scope.answers = [
                {
                    initialYear: $scope.config.initialYear,
                    finalYear: $scope.config.finalYear,
                    landUse: firstLandUse,
                    pixelBorder: false
                }
            ];
        }

        var loadCampaignConfig = function(callback) {
            requester._get('campaign/config', {}, function(config) {
                if (config) {
                    bdcGrid.configure(config);
                    if ($scope.config.stac) {
                        $scope.seriesRange = { first: config.initialYear, last: config.finalYear };
                        $scope.chartFilterStartYear = config.initialYear;
                        $scope.chartFilterEndYear = config.finalYear;
                    }
                    // Aplicado antes do callback: generateMaps roda nele e a grade
                    // nasce com o zoom configurado, mesmo que a cópia da campanha na
                    // sessão de login esteja desatualizada.
                    if (Number.isInteger(config.zoomLevel)) {
                        $scope.config.zoomLevel = config.zoomLevel;
                    }
                    if (config.sampleMarker) {
                        $scope.config.sampleMarker = sampleMarkerService.core.normalize(config.sampleMarker);
                    }
                    $scope.config.propertyDisplay = PointPropertyDisplayCore.normalize(config.propertyDisplay);
                    // Atualizar as configurações de visualização
                    $scope.showTimeseries = config.showTimeseries;
                    $scope.showPointInfo = config.showPointInfo;
                    $scope.useDynamicMaps = config.useDynamicMaps;
                    // TKT-000006: flag que indica se os gráficos devem ser
                    // carregados automaticamente após abrir o ponto.
                    // Padrão true para retrocompatibilidade com campanhas
                    // existentes que não possuem o campo.
                    $scope.autoLoadTimeseries = config.autoLoadTimeseries !== false;
                    $scope.hasVisParam = config.visParam !== null;

                    // Sincronizar classe inicial padrão com o backend (TKT-000005).
                    // Só sobrescreve quando o valor retornado existir no array landUse da
                    // campanha, evitando estado inconsistente caso a classe tenha sido
                    // removida após a configuração inicial.
                    if (Array.isArray(config.landUse) && config.landUse.length) {
                        $scope.config.landUse = config.landUse;
                    }
                    if (typeof config.defaultLandUse === 'string'
                        && config.defaultLandUse !== ''
                        && Array.isArray($scope.config.landUse)
                        && $scope.config.landUse.indexOf(config.defaultLandUse) !== -1) {
                        $scope.config.defaultLandUse = config.defaultLandUse;
                    }
                    
                    // Verificar se é Sentinel baseado no imageType PRIMEIRO
                    if (config.imageType) {
                        $scope.isSentinel = config.imageType === 'sentinel-2-l2a' || 
                                           config.imageType === 'sentinel-2' || 
                                           (config.imageType && config.imageType.toLowerCase().includes('sentinel'));
                        
                        // Verificar se é WMS
                        $scope.isWms = config.imageType === 'wms';

                        $scope.isWayback = config.imageType === 'wayback';
                    }
                    
                    // Processar configuração WMS
                    if (config.wmsConfig && config.wmsConfig.enabled) {
                        $scope.wmsEnabled = true;
                        $scope.wmsConfig = config.wmsConfig;
                        $scope.wmsPeriod = config.wmsPeriod || 'BOTH';
                        
                        // Se for WMS, forçar useDynamicMaps para true
                        if ($scope.isWms) {
                            $scope.useDynamicMaps = true;
                        }
                    }
                    
                    // Processar visparams configurados para a campanha
                    if (config.visParams && config.visParams.length > 0) {
                        if ($scope.isSentinel) {
                            // Se for Sentinel, carregar visparams do Sentinel
                            $scope.campaignSentinelVisParams = config.visParams;
                            $scope.updateSentinelVisParamsCache(); // Atualizar cache
                            
                            // Usar defaultVisParam se configurado
                            if (config.defaultVisParam && config.visParams.includes(config.defaultVisParam)) {
                                $scope.sentinelVisparam = config.defaultVisParam;
                            } else if (config.visParams.length > 0) {
                                $scope.sentinelVisparam = config.visParams[0];
                            }
                            
                            // Salvar e broadcast
                            if ($scope.sentinelVisparam) {
                                localStorage.setItem('sentinelVisparam', $scope.sentinelVisparam);
                                $scope.$broadcast('sentinelVisparamChanged', $scope.sentinelVisparam);
                            }
                        } else {
                            // Se for Landsat, carregar visparams do Landsat
                            $scope.campaignVisParams = config.visParams;
                            $scope.updateVisParamsCache(); // Atualizar cache
                            
                            // Usar defaultVisParam se configurado, senão usar o primeiro da lista
                            if (config.defaultVisParam && config.visParams.includes(config.defaultVisParam)) {
                                $scope.landsatVisparam = config.defaultVisParam;
                            } else if (config.visParams.length > 0) {
                                $scope.landsatVisparam = config.visParams[0];
                            }
                            
                            // Salvar e broadcast
                            if ($scope.landsatVisparam) {
                                localStorage.setItem('landsatVisparam', $scope.landsatVisparam);
                                $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
                            }
                        }
                    } else if (config.visParam && !$scope.isSentinel) {
                        // Compatibilidade com campo antigo visParam (apenas para Landsat)
                        $scope.landsatVisparam = config.visParam;
                        $scope.campaignVisParams = [config.visParam];
                        $scope.updateVisParamsCache(); // Atualizar cache
                        
                        localStorage.setItem('landsatVisparam', config.visParam);
                        $scope.$broadcast('landsatVisparamChanged', config.visParam);
                    }
                    
                    // Atualizar visparams disponíveis
                    $scope.updateAvailableVisParams();
                }
                
                // Chamar callback se fornecido
                if (callback) {
                    callback();
                }
            });
        };

        const loadPoint = function (data) {
            Plotly.purge('LANDSAT');
            Plotly.purge('NDVI');
            $scope.showloading = false;
            $scope.onSubmission = false;
            $scope.pointLoaded = true;
            $scope.point = data.point;
            bdcGrid.reset(data.point);
            $rootScope.total = data.total;
            $rootScope.count = data.count;
            $rootScope.current = data.current;
            $scope.datesFromService = data.point.dates;

            // Detecção preventiva: o backend rejeita com 409 DUPLICATE_INSPECTOR
            // (pointsService.js:114) se o usuário atual já consta em
            // point.userName. Avisamos antes do intérprete preencher tudo
            // e bater no erro só no fim. A comparação é exatamente a mesma
            // que o backend faz (indexOf por nome exato).
            var meName = $rootScope.user && $rootScope.user.name;
            $scope.alreadyInspected = !!(meName &&
                Array.isArray($scope.point && $scope.point.userName) &&
                $scope.point.userName.indexOf(meName) !== -1);
            if ($scope.alreadyInspected) {
                NotificationDialog.warning(
                    i18nService.translate('TEMPORAL.FORM.ALREADY_INSPECTED')
                );
            }
            // TKT-000011: resetar estado de dúvida ao carregar novo ponto.
            // O backend envia a subestrutura `doubt` dentro do próprio point
            // quando existente; exibimos o badge somente para dúvidas ABERTAs.
            $scope.pointDoubt = (data.point && data.point.doubt) ? data.point.doubt : null;

            initFormViewVariables();
            // Wayback não usa o seletor de anos do formulário legado; além
            // disso, o ramo wayback de initFormViewVariables não inicializa
            // $scope.optionYears, e generateOptionYears faria push em
            // undefined — o TypeError abortava loadPoint antes de
            // loadCampaignConfig/generateMaps e a grade nunca era montada.
            if (!$scope.isWayback) {
                generateOptionYears($scope.config.initialYear, $scope.config.finalYear);
            }

            // TKT-000031: restaurar o intervalo padrão dos filtros de gráfico
            // ao avançar para um novo ponto, evitando que o filtro do ponto
            // anterior permaneça aplicado sem indicação visual.
            $scope.chartFilterStartYear = $scope.config.initialYear || 1985;
            $scope.chartFilterEndYear = $scope.config.finalYear || new Date().getFullYear();

            // Resetar a flag sempre que carregar um novo ponto. Quando a
            // campanha estiver com autoLoadTimeseries habilitado, a flag será
            // reativada dentro do callback de loadCampaignConfig.
            $scope.showTimeseriesCharts = false;

            // Gerar mapas somente após config da campanha estar disponível
            var formInitialYear = $scope.config.initialYear;
            var formFinalYear = $scope.config.finalYear;
            loadCampaignConfig(function() {
                if ($scope.isBdc && (formInitialYear !== $scope.config.initialYear || formFinalYear !== $scope.config.finalYear)) {
                    initFormViewVariables();
                    generateOptionYears($scope.config.initialYear, $scope.config.finalYear);
                }
                generateMaps();

                // TKT-000006: quando a campanha estiver configurada para
                // carregar automaticamente os gráficos de série temporal,
                // disparar as chamadas imediatamente após o ponto ser
                // carregado, sem exigir clique do inspector.
                if ($scope.autoLoadTimeseries && $scope.showTimeseries &&
                    $scope.point && !$scope.isChaco) {
                    $scope.showTimeseriesCharts = true;
                    if ($scope.config.stac) return;
                    if (typeof createModisChart === 'function') createModisChart();
                    if (typeof createModisNdwiChart === 'function') createModisNdwiChart();
                    if (typeof createLandsatChart === 'function') createLandsatChart();
                    if (typeof createLandsatNdwiChart === 'function') createLandsatNdwiChart();
                }
            });

            $scope.counter = 0;

        }

        initCounter();
        
        $scope.showloading = true;
        requester._get('points/next-point', loadPoint);

        // requester._get('mapbiomas/capabilities',function(mosaics) {
        //     if (mosaics && mosaics.length > 0) {
        //         $scope.planetMosaics = mosaics.map(mosaic => ({
        //             name: mosaic.name,
        //             firstAcquired: moment(mosaic.date).toDate(),
        //             lastAcquired: moment(mosaic.date).toDate(),
        //         }));
        //     }
        // });
        //
        // $scope.hasPlanetMosaicForYear = function(year) {
        //     return $scope.planetMosaics.some(mosaic => {
        //         const firstYear = mosaic.firstAcquired.getFullYear();
        //         const lastYear = mosaic.lastAcquired.getFullYear();
        //         return year >= firstYear && year <= lastYear;
        //     });
        // };
        $scope.hasMosaicForYear = function (year) {
            // garante que o ano é number e evita erro se as listas ainda não chegaram
            const y = Number(year);
            const sentinelOk = Array.isArray($scope.sentinelMosaics) && $scope.sentinelMosaics.some(m =>
                Array.isArray(m.years) && m.years.includes(y)
            );
            if (sentinelOk) {
                return true;
            }
            // Anos sem Sentinel (anteriores a 2017) ainda têm cobertura
            // Landsat: o modal de comparação degrada para "só Landsat"
            // quando a camada Sentinel não existe para o ano.
            const landsatCap = Array.isArray($scope.tilesCapabilities)
                ? $scope.tilesCapabilities.find(c => c.satellite === 'landsat')
                : null;
            return !!(landsatCap && Array.isArray(landsatCap.year) && landsatCap.year.includes(y));
        };

        // Carregar capabilities unificado (Sentinel + Landsat)
        requester._get('capabilities', function(capabilities) {
            $scope.tilesCapabilities = capabilities || [];
            
            if (Array.isArray(capabilities)) {
                // Processar capabilities do Sentinel
                $scope.sentinelMosaics = capabilities
                    .filter(c => c.satellite === 'sentinel')
                    .map(c => ({
                        name: c.name,
                        display_name: c.display_name,
                        years: c.year,          // [2017 … 2025]
                        periods: c.period,      // ["WET","DRY","MONTH"]
                        visparams: c.visparam,  // ["tvi-green", …]
                        visparam_details: c.visparam_details // detalhes completos dos visparams
                    }));
                
                // Processar capabilities do Landsat
                const landsatCap = capabilities.find(c => c.satellite === 'landsat');
                if (landsatCap) {
                    $scope.landsatCapabilities = [landsatCap];
                    $scope.landsatVisparams = landsatCap.visparam || [];
                    $scope.landsatVisparamDetails = landsatCap.visparam_details || [];
                }
                
                // Processar capabilities do Sentinel
                const sentinelCap = capabilities.find(c => c.satellite === 'sentinel');
                if (sentinelCap) {
                    $scope.sentinelCapabilities = [sentinelCap];
                    $scope.sentinelVisparams = sentinelCap.visparam || [];
                    $scope.sentinelVisparamDetails = sentinelCap.visparam_details || [];
                }
                
                // Atualizar visparams disponíveis após carregar os detalhes
                $scope.updateAvailableVisParams();
            } else {
                $scope.sentinelMosaics = [];
                $scope.landsatCapabilities = [];
                $scope.landsatVisparams = [];
                $scope.landsatVisparamDetails = [];
            }
        });

        // Linhas guardadas em variável de escopo: uma função chamada pelo
        // ng-repeat devolveria objetos novos a cada digest (infdig).
        function refreshPointPropertyRows() {
            $scope.pointPropertyRows = PointPropertyDisplayCore.rows(
                $scope.point && $scope.point.properties,
                $scope.config && $scope.config.propertyDisplay,
                i18nService.currentLanguage
            );
        }

        $scope.$watch('point', refreshPointPropertyRows);
        $scope.$watch('config.propertyDisplay', refreshPointPropertyRows, true);
        $scope.$on('languageChanged', refreshPointPropertyRows);
        
        // Função para formatar data do mapa - mostra apenas ano se for 00/00/YYYY
        $scope.formatMapDate = function(dateString) {
            if (!dateString) return '';
            
            // Verificar se é no formato 00/00/YYYY
            if (dateString.startsWith('00/00/')) {
                return dateString.split('/')[2]; // Retorna apenas o ano
            }

            // Datas ISO de campanhas Wayback são formatadas sem passar por
            // new Date: a interpretação UTC de 'YYYY-MM-DD' recuava a
            // legenda 1 dia em fusos negativos e a data da célula divergia
            // da lista de datas do formulário. Restrito a isWayback para
            // não alterar nenhum comportamento das campanhas legadas.
            if ($scope.isWayback) {
                var isoDateBR = waybackGridService.core.formatDateBR(dateString);
                if (isoDateBR) return isoDateBR;
            }

            // Caso contrário, formatar como data normal
            try {
                var date = new Date(dateString);
                if (isNaN(date.getTime())) {
                    // Se não conseguir converter para data, extrair o ano da string
                    var parts = dateString.split('/');
                    if (parts.length === 3) {
                        return parts[2]; // Retorna apenas o ano
                    }
                    return dateString;
                }
                
                var day = String(date.getDate()).padStart(2, '0');
                var month = String(date.getMonth() + 1).padStart(2, '0');
                var year = date.getFullYear();
                
                return `${day}/${month}/${year}`;
            } catch (e) {
                return dateString;
            }
        };
        
        $scope.openMosaicDialog = function(map, point, config) {
            // const mosaicsForYear = $scope.planetMosaics.filter(mosaic => {
            //     const firstYear = new Date(mosaic.firstAcquired).getFullYear();
            //     const lastYear = new Date(mosaic.lastAcquired).getFullYear();
            //     const mapYear = new Date(map.date).getFullYear();
            //     return mapYear >= firstYear && mapYear <= lastYear;
            // });

            // ano do “thumbnail” que o usuário clicou
            const mapYear = map.year || Number(new Date(map.date).getFullYear());

            // Sentinel-2 harmonizado cobre o ano?
            const mosaicsForYear = $scope.sentinelMosaics.filter(m =>
                Array.isArray(m.years) && m.years.includes(mapYear)
            );

            $uibModal.open({
                controller: 'MosaicDialogController',
                templateUrl: 'views/mosaic-dialog.tpl.html',
                windowClass: 'modal-80-percent',
                resolve: {
                    mosaics: function() {
                        return mosaicsForYear;
                    },
                    map: function() {
                        return map;
                    },
                    point: function() {
                        return point;
                    },
                    config: function() {
                        return config;
                    },
                    tilesCapabilities: function() {
                        return $scope.tilesCapabilities;
                    },
                    period: function() {
                        return $scope.period;
                    }
                }
            });
        };
    });
});

// ---------------------------------------------------------------------
// TKT-000011: controller do modal de registro de dúvida pelo intérprete.
// Mantido neste arquivo (co-localizado com temporalController) para
// reduzir acoplamento cross-file e facilitar manutenção conjunta.
// ---------------------------------------------------------------------
Application.controller('DoubtRegisterModalController', function ($scope, $uibModalInstance, $http, pointId, campaignId, years, i18nService) {
    $scope.pointId = pointId;
    $scope.campaignId = campaignId;
    $scope.years = years || [];
    $scope.form = { text: '', year: '' };
    $scope.submitting = false;
    $scope.errorMessage = null;
    $scope.errorDetail = null;

    $scope.cancel = function () {
        $uibModalInstance.dismiss('cancel');
    };

    $scope.submit = function () {
        $scope.errorMessage = null;
        $scope.errorDetail = null;
        var text = ($scope.form.text || '').trim();
        if (text.length < 5) {
            $scope.errorMessage = i18nService.translate('DOUBT.MIN_LENGTH_ERROR');
            return;
        }
        if (text.length > 2000) {
            $scope.errorMessage = i18nService.translate('DOUBT.MAX_LENGTH_ERROR');
            return;
        }

        var payload = { text: text };
        if ($scope.form.year) {
            payload.year = parseInt($scope.form.year, 10);
        }

        $scope.submitting = true;
        $http.post('/service/points/' + encodeURIComponent(pointId) + '/doubt', payload)
            .then(function (response) {
                $scope.submitting = false;
                $uibModalInstance.close(response.data);
            }, function (error) {
                $scope.submitting = false;
                // O servidor responde sempre em português: a mensagem principal
                // segue o idioma da interface e o texto do servidor fica como
                // detalhe, útil para quem presta suporte.
                $scope.errorMessage = i18nService.translate('DOUBT.REGISTER_FAILED');
                $scope.errorDetail = (error && error.data && error.data.error) || null;
            });
    };
});
