'uses trict';

// Sentinel que sinaliza ao servidor "apenas pontos não consolidados", sem
// depender de strings traduzidas. Espelha
// src/server/controllers/supervisor.js (NOT_CONSOLIDATED_TOKEN). Após o
// checkbox dedicado, o token é enviado em filter.notConsolidatedOnly em
// vez de em filter.landUse; o fallback no servidor cobre o cliente legado.
var NOT_CONSOLIDATED_TOKEN = '__NOT_CONSOLIDATED__';

Application.controller('supervisorController', function ($rootScope, $scope, $location, $interval, $window, requester, fakeRequester, util, $uibModal, $timeout, i18nService, NotificationDialog, waybackGridService, sampleMarkerService, bdcImageryService) {
    var bdcGrid = bdcImageryService.bindGrid($scope, true);
    // Sequência monotônica de submits — usada por isCurrent() em $scope.submit
    // para descartar respostas obsoletas de chamadas que perderam a corrida
    // (cliques rápidos Anterior/Próximo, troca rápida de filtro etc.).
    var submitSeq = 0;
    $scope.onlyNotConsolidated = false;

    $scope.showCharts = false
    $scope.showChartsLandsat = false;
    $scope.showChartsLandsatNdwi = false;
    $scope.showChartsModisNdwi = false;
    $scope.showCorrectCampaign = false;
    $scope.showloading = true;
    $scope.planetMosaics = [];
    $scope.sentinelMosaics   = [];
    $scope.tilesCapabilities = [];
    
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
    $scope.campaignVisParams = [];
    $scope.defaultCampaignVisParam = null;
    $scope.campaignSentinelVisParams = [];
    $scope.defaultCampaignSentinelVisParam = null;
    
    // Função para atualizar o visparam do Landsat e propagar para todos os mapas
    $scope.updateLandsatVisparam = function() {
        localStorage.setItem('landsatVisparam', $scope.landsatVisparam);
        // Atualizar o default da campanha na memória
        if ($scope.config) {
            $scope.config.defaultVisParam = $scope.landsatVisparam;
        }
        // Atualizar também a variável defaultCampaignVisParam
        $scope.defaultCampaignVisParam = $scope.landsatVisparam;
        // Broadcast para todas as diretivas landsat-map atualizarem
        $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
    };
    
    // Função para atualizar o visparam do Sentinel e propagar para todos os mapas
    $scope.updateSentinelVisparam = function(value) {
        // O valor pode vir do parâmetro ou do scope
        var newVisparam = value || $scope.sentinelVisparam;
        
        console.log('updateSentinelVisparam chamado com:', newVisparam);
        
        // Garantir que temos um valor válido
        if (!newVisparam) {
            console.warn('updateSentinelVisparam: valor inválido');
            return;
        }
        
        // Atualizar o modelo
        $scope.sentinelVisparam = newVisparam;
        
        // Salvar no localStorage
        localStorage.setItem('sentinelVisparam', newVisparam);
        
        // Atualizar o default da campanha na memória
        if ($scope.config) {
            $scope.config.defaultVisParam = newVisparam;
        }
        
        // Atualizar também a variável defaultCampaignSentinelVisParam
        $scope.defaultCampaignSentinelVisParam = newVisparam;
        
        // Broadcast para todas as diretivas sentinel-map atualizarem
        $scope.$broadcast('sentinelVisparamChanged', newVisparam);
        
        console.log('Sentinel visparam atualizado para:', newVisparam);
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
            console.log('campaignSentinelVisParams vazio ou indefinido');
            return [];
        }
        
        console.log('campaignSentinelVisParams:', $scope.campaignSentinelVisParams);
        console.log('sentinelVisparamDetails:', $scope.sentinelVisparamDetails);
        
        var result = [];
        
        // Se temos detalhes dos visparams, usar a ordem da campanha
        if ($scope.sentinelVisparamDetails && $scope.sentinelVisparamDetails.length > 0) {
            // Preservar a ordem original da campanha
            $scope.campaignSentinelVisParams.forEach(function(vpName) {
                var detail = $scope.sentinelVisparamDetails.find(function(d) {
                    return d.name === vpName;
                });
                if (detail) {
                    result.push(detail);
                    console.log('Adicionado visparam:', detail.name, '- Display:', detail.display_name);
                }
            });
        } else {
            // Fallback: criar objetos básicos com nomes amigáveis
            var displayNames = {
                'tvi-green': 'TVI Green',
                'tvi-red': i18nService.translate('VIS_PARAMS.TVI_RED'),
                'rgb': i18nService.translate('SUPERVISOR.MAP.NATURAL_COLOR'),
                'false-color': i18nService.translate('SUPERVISOR.MAP.FALSE_COLOR')
            };
            
            result = $scope.campaignSentinelVisParams.map(function(vp) {
                var obj = {
                    name: vp,
                    display_name: displayNames[vp] || vp
                };
                console.log('Criado visparam fallback:', obj.name, '- Display:', obj.display_name);
                return obj;
            });
        }
        
        console.log('availableSentinelVisParams final:', result);
        return result;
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
    
    // Função para formatar data do mapa - mostra apenas ano se for 00/00/YYYY
    $scope.formatMapDate = function(dateString) {
        if (!dateString) return '';
        
        // Verificar se é no formato 00/00/YYYY
        if (dateString.startsWith('00/00/')) {
            return dateString.split('/')[2]; // Retorna apenas o ano
        }

        // Datas ISO de campanhas Wayback são formatadas sem passar por
        // new Date: a interpretação UTC de 'YYYY-MM-DD' recuava a legenda
        // 1 dia em fusos negativos e a data da célula divergia da exibida
        // na tela do intérprete. Restrito a isWayback para não alterar
        // nenhum comportamento das campanhas legadas.
        if ($scope.isWayback) {
            var isoDateBR = waybackGridService.core.formatDateBR(dateString);
            if (isoDateBR) return isoDateBR;
        }

        // Caso contrário, formatar como data normal
        try {
            var date = new Date(dateString);
            if (!isNaN(date.getTime())) {
                var day = ('0' + date.getDate()).slice(-2);
                var month = ('0' + (date.getMonth() + 1)).slice(-2);
                var year = date.getFullYear();
                return day + '/' + month + '/' + year;
            }
        } catch (e) {
            // Se falhar, retornar a string original
        }
        return dateString;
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

    // Função para determinar a classe CSS da seção de informações do ponto
    $scope.getPointInfoClass = function() {
        // Sempre mostrar o painel lateral - showPointInfo controla apenas a seção de localização
        return 'col-xs-12 col-sm-6 col-md-4 col-lg-3';
    };

    // Função para determinar a classe CSS da seção da tabela
    $scope.getTableClass = function() {
        // Sempre usar o layout padrão - showPointInfo não afeta o tamanho da tabela
        return 'col-xs-12 col-sm-6 col-md-8 col-lg-9';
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

    $rootScope.campaignFinished = false
    util.waitUserData(function () {
        $scope.showloading = false;
        $scope.size = 4;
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
            landUse: $rootScope.user.campaign.landUse
        }

        $scope.isChaco = ($rootScope.user.campaign._id.indexOf('chaco') != -1);
        $scope.isRaisg = ($rootScope.user.campaign._id.indexOf('samples') != -1 || $rootScope.user.campaign._id.indexOf('raisg') != -1);
        $scope.isSentinel = $rootScope.user.campaign.hasOwnProperty('image') && $rootScope.user.campaign['image'] === 'sentinel-2-l2a'
        // F1 (mesma correção do temporal.js): isWayback precisa estar correto
        // ANTES do primeiro submit() -> loadPoint -> generateMaps (síncrono).
        // loadCampaignConfig só resolve depois, via callback assíncrono —
        // setar a flag apenas lá deixaria a grade do 1º ponto renderizar em
        // modo legado por uma volta de digest. $rootScope.user.campaign já é
        // o documento completo da campanha nesta altura, análogo a isSentinel
        // acima. loadCampaignConfig mantém a atribuição como refresh
        // autoritativo (campanha pode ter sido reconfigurada).
        $scope.isWayback = !!($rootScope.user && $rootScope.user.campaign && $rootScope.user.campaign.imageType === 'wayback');

        $scope.dataTab = [
            {"name": i18nService.translate('TABS.USERS'), "checked": true},
            {"name": i18nService.translate('TABS.POINTS'), "checked": false}
        ];

        $scope.dataTimePoints = [
            {"data": i18nService.translate('CHARTS.POINT_INSPECTION_TIME')},
            {"data": i18nService.translate('CHARTS.AVG_TIME_ALL_POINTS')}
        ];

        $scope.sortTimeInspection = function (element) {
            angular.forEach($scope.dataTab, function (elem) {
                elem.checked = false;
            });

            element.checked = !element.checked;
        }

        $scope.formPlus = function () {
            var prevIndex = $scope.answers.length - 1;
            var initialYear = $scope.answers[prevIndex].finalYear + 1

            if ($scope.answers[prevIndex].finalYear == $scope.config.finalYear)
                return;

            var finalYear = $scope.config.finalYear;

            generateOptionYears(initialYear, finalYear);

            $scope.answers.push(
                {
                    initialYear: initialYear,
                    finalYear: finalYear,
                    landUse: $scope.config.landUse[1]
                }
            )
        }

        $scope.formSubtraction = function () {
            if ($scope.answers.length >= 1) {
                $scope.answers.splice(-1, 1);
                $scope.optionYears.splice(-1, 1);
            }
        }

        $scope.submitForm = function () {
            var formPoint = {
                _id: $scope.point._id,
                inspection: {
                    counter: $scope.counter,
                    form: $scope.answers
                }
            }

            $scope.onSubmission = true;

            requester._post('points/next-point', {"point": formPoint}, loadPoint);
        }

        $scope.changePeriod = function (season, keepMonth) {
            if (season === $scope.period) {
                if (!keepMonth && $scope.config.stac) $scope.config.stac.month = null;
                return;
            }
            if (season && $scope.config.stac) $scope.config.stac.month = null;
            var newPeriod = season || ($scope.period === 'DRY' ? 'WET' : 'DRY');
            var scrollPosition = window.pageYOffset || document.documentElement.scrollTop;

            if ($scope.newValue == undefined)
                $scope.newValue = true;

            $scope.newValue = !$scope.newValue;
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

        var generateOptionYears = function (initialYear, finalYear) {
            var options = [];
            for (var year = initialYear; year <= finalYear; year++) {
                options.push(year);
            }
            $scope.optionYears.push(options);
        }

        var getDateImages = function () {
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

                    Plotly.newPlot(gd, data, layout, {displayModeBar: false});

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

                        Plotly.newPlot(gd, filteredData, layout, { displayModeBar: false });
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

                    Plotly.newPlot(gd, data, layout, { displayModeBar: false });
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

                    Plotly.newPlot(gd, data, layout, { displayModeBar: false });

                    window.onresize = function () {
                        Plotly.Plots.resize(gd);
                    };
                } else {
                    $scope.showChartsModisNdwi = false;
                }
            });
        };

        // Função helper para determinar o sensor Landsat baseado no ano usando collections
        var getLandsatSensor = function(year) {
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
            var collections = $scope.landsatCapabilities[0].collections;
            for (var collectionId in collections) {
                var collection = collections[collectionId];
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
        // Mesma lógica de temporal.js (generateWaybackMaps), incluindo o
        // guard "preserve" e o .catch de rede.
        var generateWaybackMaps = function () {
            $scope.maps = [];
            $scope.waybackGridLoading = true;
            waybackGridService.getReleasesIndex().then(function (releasesIndex) {
                $scope.maps = waybackGridService.core.buildGrid($scope.point, $scope.config, releasesIndex);

                // "Recarregar mapas" (reloadMaps -> generateMaps) chama esta
                // função para o MESMO ponto. O grid não muda entre reloads,
                // então só reconstrói answers/waybackOptionDates quando não
                // há respostas wayback válidas em andamento — evita apagar o
                // que já foi preenchido.
                var preserve = $scope.answers.length > 0 && $scope.answers[0].hasOwnProperty('initialDate');
                if (!preserve) {
                    $scope.answers = waybackGridService.core.buildInitialAnswers(
                        $scope.maps, ($scope.config && $scope.config.defaultLandUse) || '');
                    $scope.waybackOptionDates = [waybackGridService.core.optionEntries($scope.maps, null)];
                }
                $scope.waybackGridLoading = false;
            }).catch(function () {
                // Falha de rede ao buscar o índice de releases: zera o
                // loading para o aviso WAYBACK_NO_IMAGES aparecer (maps
                // permanece [] do reset acima) em vez de travar em
                // "carregando" para sempre.
                $scope.waybackGridLoading = false;
            });
        };

        var generateMaps = function () {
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
                    if (image && image.datetime) {
                        date = image.datetime
                    }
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

        var initCounter = function () {
            $scope.counter = 0;
            $interval(function () {
                $scope.counter = $scope.counter + 1;
            }, 1000);
        }

        var initFormViewVariables = function () {
            if ($scope.isWayback) {
                // Wayback: answers é (re)montado por generateWaybackMaps
                // (depende da grade, que é assíncrona). Aqui apenas zera o
                // estado, mesmo padrão de temporal.js.
                $scope.answers = [];
                $scope.waybackOptionDates = [];
                return;
            }
            $scope.optionYears = [];

            // TKT-000031: iniciar a primeira caixa no começo da série temporal,
            // alinhando o comportamento do supervisor ao do inspector padrão.
            $scope.answers = [
                {
                    initialYear: $scope.config.initialYear,
                    finalYear: $scope.config.initialYear,
                    landUse: $scope.config.landUse[1]
                }
            ];
        }

        $scope.submit = function (index) {
            // Cada submit recebe um ID novo. As callbacks descartam suas
            // respostas se outro submit já foi disparado depois — evita que
            // uma resposta lenta sobrescreva o estado da última seleção do
            // usuário (causa raiz do "filtro afrouxa após clicar rápido").
            var myId = ++submitSeq;
            var isCurrent = function () { return myId === submitSeq; };

            $scope.showloading = true;
            var filter = {
                "index": index
            };

            $scope.changeClass = function (index) {
                for (var i = index; i < $scope.selectedLandUses.length; i++) {
                    $scope.selectedLandUses[i] = $scope.selectedLandUses[index]
                }
            }

            var allText = i18nService.translate('COMMON.ALL');

            if ($scope.selectedLandUse && $scope.selectedLandUse != allText)
                filter["landUse"] = $scope.selectedLandUse;

            if ($scope.selectUserNames && $scope.selectUserNames != allText)
                filter["userName"] = $scope.selectUserNames;

            if ($scope.selectBiomes && $scope.selectBiomes != allText)
                filter["biome"] = $scope.selectBiomes;

            if ($scope.selectUf && $scope.selectUf != allText)
                filter["uf"] = $scope.selectUf;

            if ($scope.typeSort == 'timeInspection') {
                filter["timeInspection"] = true;
            }

            if ($scope.typeSort == 'agreementPoint') {
                filter["agreementPoint"] = true;
            }

            // Dimensão "apenas não consolidados" — independente de classe.
            if ($scope.onlyNotConsolidated) {
                filter["notConsolidatedOnly"] = true;
            }

            updatedClassConsolidated(filter);
            getClassLandUse(filter);
            // Cada *Filter recebe SEU PRÓPRIO clone — assim, as gravações
            // defensivas (if (filter.X == undefined) filter.X = allText) que
            // cada callback faz não vazam entre as chamadas paralelas.
            landUseFilter(Object.assign({}, filter), isCurrent);
            usersFilter(Object.assign({}, filter), isCurrent);
            biomeFilter(Object.assign({}, filter), isCurrent);
            ufFilter(Object.assign({}, filter), isCurrent);

            requester._post('points/get-point', filter, function (data) {
                if (!isCurrent()) return;
                loadPoint(data);
            });
            $scope.showloading = false;
        }

        var updatedClassConsolidated = function (callback) {
            $scope.saveClass = function (element) {
                var result = {}
                $scope.objConsolidated = $scope.selectedLandUses

                result._id = $scope.point._id
                result.class = $scope.objConsolidated

                requester._post('points/updatedClassConsolidated', result, function (data) {
                    var aux = 0;
                    var flagError = true

                    for (var i = 0; i < $scope.objConsolidated.length; i++) {
                        if ($scope.objConsolidated[i] == i18nService.translate('COMMON.NOT_CONSOLIDATED')) {
                            if (flagError)
                                NotificationDialog.error(i18nService.translate('ALERTS.FILL_ALL_FIELDS'));
                            flagError = false;

                        } else {
                            aux++

                            if (aux == $scope.objConsolidated.length) {
                                $scope.submit(1)
                                $scope.modeEdit = false;
                                $scope.buttonEdit = false;
                            }
                        }
                    }

                    aux = 0;
                });
            }
        }

        var getClassLandUse = function (filter) {
            requester._get('points/landUses', function (getLandUses) {
                $scope.getLandUses = getLandUses;
                $scope.buttonEdit = false;

                $scope.editClass = function (element) {
                    var arrayConsolid = $scope.objConsolidated
                    $scope.selectedLandUses = []
                    $scope.modeEdit = true;

                    for (var i = 0; i < arrayConsolid.length; i++) {
                        $scope.selectedLandUses.push(arrayConsolid[i])
                    }
                    $scope.buttonEdit = true;
                }
            });
        }

        // O segundo parâmetro `isCurrent` é a sentinela de versão do submit:
        // quando outra chamada $scope.submit() acontece depois, isCurrent()
        // retorna false e a resposta é descartada. Isso evita que respostas
        // fora de ordem sobrescrevam $scope.selectX com valores antigos.
        var landUseFilter = function (filter, isCurrent) {
            requester._get('points/landUses', filter, function (landUses) {
                if (typeof isCurrent === 'function' && !isCurrent()) return;
                landUses.unshift(i18nService.translate('COMMON.ALL'));
                // Removido: o item "Não Consolidados" agora é um checkbox
                // separado ($scope.onlyNotConsolidated) — combina livremente
                // com classe/bioma/UF e o contador na header reflete o filtro
                // composto. Veja supervisor.tpl.html.

                if (filter.landUse == undefined)
                    filter.landUse = i18nService.translate('COMMON.ALL');

                $scope.selectedLandUse = filter.landUse;
                $scope.landUses = landUses;
            });
        }

        var usersFilter = function (filter, isCurrent) {
            requester._get('points/users', filter, function (userNames) {
                if (typeof isCurrent === 'function' && !isCurrent()) return;
                userNames.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.userName == undefined)
                    filter.userName = i18nService.translate('COMMON.ALL');

                $scope.selectUserNames = filter.userName;
                $scope.userNames = userNames;
            });
        }

        var biomeFilter = function (filter, isCurrent) {
            requester._get('points/biome', filter, function (biomes) {
                if (typeof isCurrent === 'function' && !isCurrent()) return;
                biomes.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.biome == undefined)
                    filter.biome = i18nService.translate('COMMON.ALL');

                $scope.selectBiomes = filter.biome;
                $scope.biomes = biomes;
            });
        }

        var ufFilter = function (filter, isCurrent) {
            requester._get('points/uf', filter, function (stateUF) {
                if (typeof isCurrent === 'function' && !isCurrent()) return;
                stateUF.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.uf == undefined)
                    filter.uf = i18nService.translate('COMMON.ALL');

                $scope.selectUf = filter.uf;
                $scope.stateUF = stateUF;
            });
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
                    $scope.hasVisParam = config.visParam !== null;
                    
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
                    
                    // Processar visparams baseado no tipo de imagem
                    if (config.visParams && config.visParams.length > 0) {
                        if ($scope.isSentinel) {
                            // Se for Sentinel, carregar visparams do Sentinel
                            $scope.campaignSentinelVisParams = config.visParams;
                            $scope.defaultCampaignSentinelVisParam = config.defaultVisParam || null;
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
                            $scope.defaultCampaignVisParam = config.defaultVisParam || null;
                            $scope.updateVisParamsCache(); // Atualizar cache
                            
                            // Se houver defaultVisParam, usar ele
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
                        $scope.defaultCampaignVisParam = config.visParam;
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

        var loadPoint = function (data) {
            Plotly.purge('LANDSAT');
            Plotly.purge('NDVI');

            // Protege contra resposta sem ponto — pode acontecer quando o índice
            // pedido excede o total (ex.: deep-link ?pointIndex=N com N>total
            // após remoção de pontos) ou quando a campanha está vazia.
            if (!data || !data.point) {
                console.warn('No point returned for requested filters/index');
                NotificationDialog.warning(i18nService.translate('ALERTS.NO_UNCONSOLIDATED_POINTS'));
                return;
            }
            $scope.showTimeseriesCharts = false;
            $scope.campaign = data.campaign;
            $scope.objConsolidated = data.point.classConsolidated;
            $scope.onSubmission = false;
            $scope.pointLoaded = true;
            $scope.point = data.point;
            bdcGrid.reset(data.point);
            loadPointDoubt(data.point._id);
            $rootScope.total = data.total;
            $rootScope.count = data.count;
            $rootScope.current = data.current;
            $scope.datesFromService = data.point.dates;
            $scope.timeInspectionPoint = data.point.dataPointTime.slice(-1)[0].totalPointTime * data.point.userName.length;

            initFormViewVariables();
            //generateOptionYears($scope.config.initialYear, $scope.config.finalYear);
            getCampaignMatadata();

            // TKT-000031: restaurar o intervalo padrão dos filtros de gráfico
            // ao carregar um novo ponto, evitando herdar o filtro anterior.
            $scope.chartFilterStartYear = ($scope.config && $scope.config.initialYear) || 1985;
            $scope.chartFilterEndYear = ($scope.config && $scope.config.finalYear) || new Date().getFullYear();

            var formInitialYear = $scope.config.initialYear;
            var formFinalYear = $scope.config.finalYear;
            loadCampaignConfig(function() {
                if ($scope.isBdc && (formInitialYear !== $scope.config.initialYear || formFinalYear !== $scope.config.finalYear)) {
                    initFormViewVariables();
                }
                generateMaps();
            });
            
            $scope.counter = 0;

            $scope.total = data.totalPoints;
        }

        initCounter();

        // Deep-link vindo de /tickets: quando a URL traz ?pointIndex=N,
        // abrimos a tela já posicionada no ponto solicitado (valores
        // inválidos caem silenciosamente para o índice 1).
        var initialIndex = 1;
        var qs = $location.search();
        var parsed = parseInt(qs && qs.pointIndex, 10);
        if (!isNaN(parsed) && parsed >= 1) {
            initialIndex = parsed;
            if (!$scope.point) $scope.point = {};
            $scope.point.index = initialIndex;
        }

        $scope.submit(initialIndex);

        var correctCampain = () => {
            $scope.showloading = true;
            requester._get(`campaign/correct`, {
                "campaign": $rootScope.user.campaign._id
            }, function (data) {
                $scope.showloading = false;
                if (data) {
                    NotificationDialog.success(i18nService.translate('ALERTS.POINTS_CORRECTED', {count: data}));
                } else {
                    NotificationDialog.info(i18nService.translate('ALERTS.CAMPAIGN_NO_ISSUES'));
                }
            });
        }

        const getCampaignMatadata = () => {
            $scope.showloading = true;
            requester._get(`dashboard/points-inspection`, function (data) {
                $scope.showloading = false;
                $rootScope.campaignFinished = data.pointsInspection === 0 && data.pointsNoComplet === 0;
            });

        }
        $window.addEventListener("keydown", (event) => {
                if (event.key !== undefined) {
                    if (event.key === 'F10') {
                        correctCampain()
                        event.preventDefault();
                    }
                }
            }, true);

        $scope.downloadCSVBorda = function() {
            window.open('service/campaign/csv-borda', '_blank')
        };
        // ------------------------------------------------------------------
        // Dúvidas do ponto (2026-08-18)
        //
        // A tela exibe o rótulo da dúvida — "não visto", "resolvido" ou
        // "exemplo" — e permite ao supervisor alterá-lo. O rótulo é derivado
        // no servidor a partir do estado da dúvida, e não guardado em um
        // segundo campo de status: assim, uma dúvida resolvida pelo painel
        // administrativo já aparece como resolvida aqui, sem sincronização.
        // ------------------------------------------------------------------
        $scope.doubt = null;
        $scope.doubtMark = null;
        $scope.doubtSaving = false;

        var deriveDoubtMark = function (doubt) {
            if (!doubt) return null;
            if (doubt.example === true) return 'EXEMPLO';
            if (doubt.status === 'RESOLVIDA') return 'RESOLVIDO';
            return 'NAO_VISTO';
        };

        var loadPointDoubt = function (pointId) {
            $scope.doubt = null;
            $scope.doubtMark = null;
            if (!pointId) {
                return;
            }
            // Ponto sem dúvida devolve doubt: null — o bloco simplesmente não
            // aparece. Falhas de leitura também deixam o bloco oculto, sem
            // interromper o carregamento do ponto.
            var onLoaded = function (result) {
                var doubt = result && result.doubt;
                $scope.doubt = doubt || null;
                $scope.doubtMark = deriveDoubtMark(doubt);
            };
            onLoaded.error = function () {
                $scope.doubt = null;
                $scope.doubtMark = null;
            };
            requester._get('points/' + encodeURIComponent(pointId) + '/doubt', onLoaded);
        };

        $scope.setDoubtMark = function (mark) {
            if (!$scope.point || !$scope.doubt || $scope.doubtSaving) {
                return;
            }
            if (mark === $scope.doubtMark) {
                return;
            }

            $scope.doubtSaving = true;
            var onSaved = function (result) {
                $scope.doubtSaving = false;
                $scope.doubt = (result && result.doubt) || $scope.doubt;
                $scope.doubtMark = (result && result.mark) || deriveDoubtMark($scope.doubt);
                NotificationDialog.success(i18nService.translate('SUPERVISOR.DOUBT.MARK_SAVED'));
            };
            // `requester` só propaga falhas de HTTP quando o callback expõe
            // `.error` (ver others/services.js); sem isso, uma recusa de
            // permissão sumiria sem aviso.
            onSaved.error = function (error) {
                $scope.doubtSaving = false;
                NotificationDialog.error(
                    (error && error.error) || i18nService.translate('SUPERVISOR.DOUBT.MARK_FAILED')
                );
            };
            requester._put('points/' + encodeURIComponent($scope.point._id) + '/doubt/supervisor-mark', {
                mark: mark
            }, onSaved);
        };

        $scope.removeInspections = () => {
            NotificationDialog.confirm(i18nService.translate('ALERTS.CONFIRM_REMOVE_INSPECTIONS', {pointId: $scope.point._id})).then(function(confirmed) {
                if (!confirmed) {
                    return;
                }

                const pointId = $scope.point._id;
                // `requester._get` só propaga falhas de HTTP quando o callback
                // expõe a propriedade `.error` (ver others/services.js). Sem
                // ela, respostas 401/403/500 eram descartadas em silêncio e o
                // botão parecia simplesmente não funcionar.
                const onSuccess = function (data) {
                    if (data) {
                        NotificationDialog.success(i18nService.translate('ALERTS.INSPECTIONS_REMOVED', {pointId: pointId}));
                        $scope.submit($scope.point.index);
                    }
                };
                onSuccess.error = function (error) {
                    NotificationDialog.error(
                        (error && error.error) || i18nService.translate('ALERTS.INSPECTIONS_REMOVE_FAILED', {pointId: pointId})
                    );
                };

                requester._get(`campaign/removeInspections?pointId=${pointId}`, onSuccess);
            });
        };

        // requester._get('mapbiomas/capabilities', function(mosaics) {
        //     if (mosaics && mosaics.length > 0) {
        //         $scope.planetMosaics = mosaics.map(mosaic => ({
        //             name: mosaic.name,
        //             firstAcquired: moment(mosaic.date).toDate(),
        //             lastAcquired: moment(mosaic.date).toDate(),
        //         }));
        //     }
        // });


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
                
                // Atualizar visparams disponíveis quando capabilities carregarem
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
        
        $scope.openMosaicDialog = function(map, point, config) {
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
                size: 'lg',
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
