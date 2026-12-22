'use strict';

Application.controller('adminTemporalController', function ($rootScope, $scope, $location, $interval, $window, requester, fakeRequester, util, AdminPages, $timeout, i18nService, NotificationDialog, $routeParams, $http, $injector, sampleMarkerService) {
    var destroyed = false;
    var removalPending = false;
    $scope.compareStac = function() {
        var pilot = $scope.stacPilot;
        if (destroyed || !pilot || pilot.busy || Date.now() < pilot.retryAt) return;
        pilot.busy = true;
        pilot.result = null;
        pilot.message = null;
        var params = {year: pilot.year, month: pilot.month, visparam: pilot.profile, compare: '1'};
        var path = '/service/points/' + encodeURIComponent($scope.point._id) + '/stac-pilot';
        return $http.get(path, {params: params}).then(function(response) {
            if (destroyed || pilot !== $scope.stacPilot) return;
            if (response.status === 204) pilot.message = 'STAC.EMPTY';
            else if (response.data && response.data.gee && response.data.stac) pilot.result = response.data;
            else pilot.message = 'STAC.ERROR';
        }, function(response) {
            if (destroyed || pilot !== $scope.stacPilot) return;
            if (response.status === 429 || response.status === 503) {
                var seconds = Number(response.headers('Retry-After')) || 30;
                pilot.retryAt = Date.now() + seconds * 1000;
                pilot.message = 'STAC.WAIT';
                pilot.seconds = seconds;
                $timeout(function() {
                    if (!destroyed && $scope.stacPilot === pilot && pilot.message === 'STAC.WAIT' &&
                        Date.now() >= pilot.retryAt) pilot.message = null;
                }, seconds * 1000);
            } else {
                pilot.message = 'STAC.ERROR';
            }
        }).finally(function() { pilot.busy = false; });
    };
    var counterTimer = null;
    var generateMaps;
    var fallbackVisparamNames = [];
    var fallbackVisparamOptions = [];
    $scope.$on('$destroy', function() {
        destroyed = true;
        if (counterTimer) $interval.cancel(counterTimer);
    });
    $scope.showCharts = false;
    $scope.showChartsLandsat = false;
    $scope.showChartsLandsatNdwi = false;
    $scope.showChartsModisNdwi = false;
    $scope.showCorrectCampaign = false;
    $scope.showloading = true;
    $scope.planetMosaics = [];
    $scope.sentinelMosaics = [];
    $scope.landsatMosaics = [];
    $scope.tilesCapabilities = [];
    
    // Estados para lazy loading
    $scope.mapStates = {};
    
    // Valores padrão para as configurações de visualização
    $scope.showTimeseries = true;
    $scope.showPointInfo = true;
    $scope.useDynamicMaps = false;
    
    // Inicializar visparam do Landsat
    $scope.landsatVisparam = localStorage.getItem('landsatVisparam') || 'landsat-tvi-false';
    
    // Inicializar visparam e período do Sentinel
    $scope.sentinelVisparam = localStorage.getItem('sentinelVisparam') || 'default';
    $scope.sentinelPeriod = localStorage.getItem('sentinelPeriod') || 'DRY';
    
    // Lista de propriedades padrão que não devem ser mostradas nas propriedades customizadas
    $scope.defaultProperties = ['biome', 'uf', 'county', 'countyCode', 'lat', 'lon', 'longitude', 'latitude'];
    
    // Configuração dos accordions
    $scope.accordions = {
        navigation: true,  // Navegação aberta por padrão
        info: true,        // Informações abertas por padrão
        maps: true,        // Mapas abertos por padrão
        timeseries: false  // Timeseries fechado por padrão
    };
    
    // Função para toggle dos accordions
    $scope.toggleAccordion = function(section) {
        $scope.accordions[section] = !$scope.accordions[section];
    };
    
    // Função para atualizar o visparam do Landsat e propagar para todos os mapas
    $scope.updateLandsatVisparam = function() {
        localStorage.setItem('landsatVisparam', $scope.landsatVisparam);
        $scope.$broadcast('landsatVisparamChanged', $scope.landsatVisparam);
    };
    
    // Função para obter visparams disponíveis da campanha
    $scope.getAvailableVisParams = function() {
        if (!$scope.campaignVisParams || $scope.campaignVisParams.length === 0) {
            return [];
        }
        
        // Se temos detalhes dos visparams, retornar com display names
        if ($scope.landsatVisparamDetails && $scope.landsatVisparamDetails.length > 0) {
            return $scope.landsatVisparamDetails.filter(function(vp) {
                return $scope.campaignVisParams.includes(vp.name);
            });
        }
        
        if (fallbackVisparamNames.length !== $scope.campaignVisParams.length ||
            fallbackVisparamNames.some(function(name, index) { return name !== $scope.campaignVisParams[index]; })) {
            fallbackVisparamNames = $scope.campaignVisParams.slice();
            fallbackVisparamOptions = fallbackVisparamNames.map(function(name) {
                return { name: name, display_name: name };
            });
        }
        return fallbackVisparamOptions;
    };
    
    // Funções para atualizar parâmetros do Sentinel
    $scope.updateSentinelVisparam = function() {
        localStorage.setItem('sentinelVisparam', $scope.sentinelVisparam);
        generateMaps(); // Regenerar mapas com novo visparam
    };
    
    $scope.updateSentinelPeriod = function() {
        localStorage.setItem('sentinelPeriod', $scope.sentinelPeriod);
        $scope.period = $scope.sentinelPeriod; // Sincronizar com o período global
        generateMaps(); // Regenerar mapas com novo período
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

    $rootScope.campaignFinished = false;
    
    // Carregar campanha do ponto ou usar campanha padrão
    var loadCampaignAndInit = function() {
        // Obter ID da campanha a partir do URL ou usar padrão
        var urlParams = $location.search();
        var campaignId = urlParams.campaignId || (!urlParams.pointId && localStorage.getItem('currentCampaignId'));
        
        if (!campaignId) {
            // Se não tiver campanha, tentar buscar do ponto
            if (urlParams.pointId) {
                $http.get('/service/admin/points/' + encodeURIComponent(urlParams.pointId)).then(function(response) {
                    if (destroyed) return;
                    if (response.data && response.data.campaign) {
                        campaignId = response.data.campaign;
                        initializeWithCampaign(campaignId);
                    } else {
                        NotificationDialog.error('Não foi possível identificar a campanha');
                        $scope.showloading = false;
                    }
                }).catch(function(error) {
                    if (destroyed) return;
                    NotificationDialog.error('Erro ao carregar informações do ponto');
                    $scope.showloading = false;
                });
            } else {
                NotificationDialog.error('Campanha não especificada');
                $scope.showloading = false;
            }
        } else {
            initializeWithCampaign(campaignId);
        }
    };
    
    var initializeWithCampaign = function(campaignId) {
        // Buscar dados da campanha
        $http.get('/api/campaigns/' + encodeURIComponent(campaignId)).then(function(response) {
            if (destroyed) return;
            var campaign = response.data;
            if (!campaign || campaign._id !== campaignId) throw new Error('Campanha não encontrada.');
            
            // Simular estrutura do user para compatibilidade
            $rootScope.user = {
                campaign: campaign
            };
            
            // Definir campaign no scope para uso nas funções
            $scope.campaign = campaign;
            $scope.isBdc = campaign.imagerySource === 'bdc';
            $scope.isStac = campaign.imagerySource === 'stac';
            
            $scope.showloading = false;
            $scope.size = 4;
            $scope.onSubmission = false;
            $scope.period = 'DRY';
            $scope.periodo = i18nService.translate('PERIODS.DRY');
            $scope.pointEnabled = true;
            $scope.config = {
                stac: $scope.isStac ? { mode: campaign.stacVisualization, imageType: campaign.imageType,
                    profiles: campaign.visParams, profile: campaign.defaultVisParam || campaign.visParams[0] } : null,
                initialYear: campaign.initialYear,
                finalYear: campaign.finalYear,
                zoomLevel: campaign.zoomLevel || 13,
                sampleMarker: sampleMarkerService.core.normalize(campaign.sampleMarker),
                landUse: campaign.landUse
            };

            $scope.isChaco = (campaign._id.indexOf('chaco') != -1);
            $scope.isRaisg = (campaign._id.indexOf('samples') != -1 || campaign._id.indexOf('raisg') != -1);
            
            // Detectar tipo de imagem baseado na campanha
            if (campaign.imageType) {
                $scope.isSentinel = campaign.imageType === 'sentinel-2-l2a' || 
                                   campaign.imageType === 'sentinel-2' || 
                                   (campaign.imageType && campaign.imageType.toLowerCase().includes('sentinel'));
            } else {
                // Fallback para detecção legacy
                $scope.isSentinel = campaign.hasOwnProperty('image') && campaign['image'] === 'sentinel-2-l2a';
            }
            
            // Aplicar configurações da campanha como no supervisor
            $scope.showTimeseries = campaign.showTimeseries !== undefined ? campaign.showTimeseries : true;
            $scope.showPointInfo = campaign.showPointInfo !== undefined ? campaign.showPointInfo : true;
            $scope.useDynamicMaps = campaign.useDynamicMaps !== undefined ? campaign.useDynamicMaps : false;
            $scope.hasVisParam = campaign.visParam !== null && campaign.visParam !== undefined;
            
            // Processar visparams configurados para a campanha
            if (campaign.visParams && campaign.visParams.length > 0) {
                $scope.campaignVisParams = campaign.visParams;
                $scope.availableVisParams = campaign.visParams;
                
                // Usar defaultVisParam se configurado, senão usar o primeiro da lista
                if (campaign.defaultVisParam && campaign.visParams.includes(campaign.defaultVisParam)) {
                    $scope.landsatVisparam = campaign.defaultVisParam;
                } else if (campaign.visParams.length > 0) {
                    $scope.landsatVisparam = campaign.visParams[0];
                }
                
                localStorage.setItem('landsatVisparam', $scope.landsatVisparam);
            } else if (campaign.visParam) {
                // Compatibilidade com campo antigo visParam
                $scope.landsatVisparam = campaign.visParam;
                $scope.campaignVisParams = [campaign.visParam];
                $scope.availableVisParams = [campaign.visParam];
                localStorage.setItem('landsatVisparam', campaign.visParam);
            }
            
            // Inicializar o resto após carregar a campanha
            initializeController();
        }).catch(function(error) {
            if (destroyed) return;
            NotificationDialog.error('Erro ao carregar dados da campanha');
            $scope.showloading = false;
        });
    };
    
    // Função para sincronizar filtros com a URL
    var syncFiltersWithUrl = function() {
        var urlParams = $location.search();
        
        // Sincronizar index
        if (urlParams.index) {
            $scope.currentIndex = parseInt(urlParams.index);
        }
        
        // Sincronizar filtros
        if (urlParams.landUse) {
            $scope.selectedLandUse = decodeURIComponent(urlParams.landUse);
        }
        
        if (urlParams.userName) {
            $scope.selectUserNames = decodeURIComponent(urlParams.userName);
        }
        
        if (urlParams.biome) {
            $scope.selectBiomes = decodeURIComponent(urlParams.biome);
        }
        
        if (urlParams.uf) {
            $scope.selectUf = decodeURIComponent(urlParams.uf);
        }
        
        if (urlParams.typeSort) {
            $scope.typeSort = urlParams.typeSort;
        }
    };
    
    // Função para atualizar a URL com os filtros atuais
    var updateUrlWithFilters = function(filter) {
        var params = {};
        
        // Sempre incluir campaignId
        if ($scope.campaign && $scope.campaign._id) {
            params.campaignId = $scope.campaign._id;
        }
        
        // Incluir index
        if (filter.index) {
            params.index = filter.index;
        }
        
        var allText = i18nService.translate('COMMON.ALL');
        
        // Incluir filtros apenas se não forem "ALL"
        if (filter.landUse && filter.landUse !== allText) {
            params.landUse = encodeURIComponent(filter.landUse);
        }
        
        if (filter.userName && filter.userName !== allText) {
            params.userName = encodeURIComponent(filter.userName);
        }
        
        if (filter.biome && filter.biome !== allText) {
            params.biome = encodeURIComponent(filter.biome);
        }
        
        if (filter.uf && filter.uf !== allText) {
            params.uf = encodeURIComponent(filter.uf);
        }
        
        if (filter.timeInspection) {
            params.typeSort = 'timeInspection';
        } else if (filter.agreementPoint) {
            params.typeSort = 'agreementPoint';
        }
        
        // Atualizar URL sem recarregar a página
        $location.search(params);
    };

    var initializeController = function() {
        // Sincronizar filtros com a URL
        syncFiltersWithUrl();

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
        };

        $scope.formPlus = function () {
            var prevIndex = $scope.answers.length - 1;
            var initialYear = $scope.answers[prevIndex].finalYear + 1;

            if ($scope.answers[prevIndex].finalYear == $scope.config.finalYear)
                return;

            var finalYear = $scope.config.finalYear;
            generateOptionYears(initialYear, finalYear);

            $scope.answers.push({
                initialYear: initialYear,
                finalYear: finalYear,
                landUse: $scope.config.landUse[1]
            });
        };

        $scope.formSubtraction = function () {
            if ($scope.answers.length >= 1) {
                $scope.answers.splice(-1, 1);
                $scope.optionYears.splice(-1, 1);
            }
        };

        $scope.submitForm = function () {
            var formPoint = {
                _id: $scope.point._id,
                inspection: {
                    counter: $scope.counter,
                    form: $scope.answers
                }
            };

            $scope.onSubmission = true;
            requester._post('admin/points/next-point', {"point": formPoint, "campaignId": $scope.campaign._id}, loadPoint);
        };

        $scope.changePeriod = function () {
            if ($scope.newValue == undefined)
                $scope.newValue = true;

            $scope.newValue = !$scope.newValue;
            $scope.period = ($scope.period == 'DRY') ? 'WET' : 'DRY';
            $scope.periodo = ($scope.period == 'DRY') ? i18nService.translate('PERIODS.WET') : i18nService.translate('PERIODS.DRY');
            generateMaps();
        };

        var generateOptionYears = function (initialYear, finalYear) {
            var options = [];
            for (var year = initialYear; year <= finalYear; year++) {
                options.push(year);
            }
            $scope.optionYears.push(options);
        };

        var getDateImages = function () {
            var date = [];
            for (var i = 0; i < $scope.maps.length; i++) {
                date.push(new Date($scope.maps[i].date));
            }
            return date;
        };

        var createModisChart = function () {
            Plotly.purge('NDVI');

            requester._get(`admin/timeseries/modis`, {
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
        };

        var createLandsatChart = function () {
            Plotly.purge('LANDSAT');

            requester._get(`admin/timeseries/landsat/ndvi`, {
                "lon": $scope.point.lon,
                "lat": $scope.point.lat
            }, function (data) {
                if (data && data.length > 0) {
                    $scope.showChartsLandsat = true;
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

                    Plotly.newPlot(gd, data, layout, { displayModeBar: false });
                    Plotly.Plots.resize(gd);

                    window.onresize = function () {
                        Plotly.Plots.resize(gd);
                    };
                }
            });
        };

        var createLandsatNdwiChart = function () {
            Plotly.purge('LANDSAT_NDWI');

            requester._get(`admin/timeseries/landsat/ndwi`, {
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

        var createModisNdwiChart = function () {
            Plotly.purge('MODIS_NDWI');

            requester._get(`admin/timeseries/modis/ndwi`, {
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

        generateMaps = function () {
            if (destroyed || !$scope.point) return;
            $scope.maps = [];
            $scope.mapStates = {};
            $scope.$broadcast('resetLazyMaps');
            if ($scope.isBdc) return;
            $scope.periodo = i18nService.translate($scope.period === 'WET' ? 'PERIODS.WET' : 'PERIODS.DRY');

            if ($scope.isStac) {
                for (var year = $scope.config.initialYear; year <= $scope.config.finalYear; year++) {
                    var index = $scope.maps.length;
                    $scope.maps.push({ year: year, index: index, date: new Date(year, 0, 1) });
                    $scope.mapStates[index] = { visible: false, loading: false };
                }
                return;
            }
            if ($scope.isSentinel) {
                generateSentinelMaps();
            } else {
                generateLandsatMaps();
            }
            

        };
        
        $scope.generateMaps = generateMaps;

        var generateSentinelMaps = function() {
            if (!$scope.sentinelMosaics || $scope.sentinelMosaics.length === 0) {
                console.warn('No Sentinel capabilities loaded yet');
                return;
            }
            
            const sentinelData = $scope.sentinelMosaics[0]; // s2_harmonized collection
            if (!sentinelData || !sentinelData.years) {
                console.warn('No Sentinel years data available');
                return;
            }
            
            // Usar período atual ou padrão
            const currentPeriod = $scope.period || 'DRY';
            const currentVisparam = $scope.sentinelVisparam || (sentinelData.visparams && sentinelData.visparams[0]) || 'default';
            
            sentinelData.years.filter(function(year) {
                return year >= $scope.config.initialYear && year <= $scope.config.finalYear;
            }).forEach(function(year) {
                // Construir URL para tiles Sentinel
                let tileUrl;
                if ($injector.has('AppConfig')) {
                    const AppConfig = $injector.get('AppConfig');
                    tileUrl = AppConfig.buildTileUrl('s2_harmonized', {
                        visparam: currentVisparam,
                        period: currentPeriod,
                        year: year
                    });
                } else {
                    tileUrl = `https://tm{s}.lapig.iesa.ufg.br/api/layers/s2_harmonized/{x}/{y}/{z}?visparam=${currentVisparam}&period=${currentPeriod}&year=${year}`;
                }
                
                // Data fictícia para compatibilidade com a interface
                const date = `01/07/${year}`;
                
                const mapIndex = $scope.maps.length;
                $scope.maps.push({
                    date: date,
                    year: year,
                    url: tileUrl,
                    bounds: $scope.point.bounds,
                    index: mapIndex,
                    period: currentPeriod,
                    visparam: currentVisparam
                });
                
                $scope.mapStates[mapIndex] = {
                    visible: false,
                    loading: false
                };
            });
            
            console.log(`Generated ${$scope.maps.length} Sentinel maps for period ${currentPeriod}`);
        };
        
        var generateLandsatMaps = function() {
            // Se temos capabilities do Landsat, usar dados dinâmicos
            if ($scope.landsatMosaics && $scope.landsatMosaics.length > 0) {
                generateLandsatMapsFromCapabilities();
            } else {
                // Usar código legacy existente
                generateLandsatMapsLegacy();
            }
        };
        
        var generateLandsatMapsFromCapabilities = function() {
            const currentPeriod = $scope.period || 'DRY';
            const currentVisparam = $scope.landsatVisparam || 'landsat-tvi-false';
            
            $scope.landsatMosaics.forEach(function(collection) {
                if (!collection.years || !Array.isArray(collection.years)) {
                    return;
                }
                
                collection.years.filter(function(year) {
                    return year >= $scope.config.initialYear && year <= $scope.config.finalYear;
                }).forEach(function(year) {
                    // Construir URL para tiles Landsat usando API de capabilities
                    let tileUrl;
                    if ($injector.has('AppConfig')) {
                        const AppConfig = $injector.get('AppConfig');
                        tileUrl = AppConfig.buildTileUrl(collection.name, {
                            visparam: currentVisparam,
                            period: currentPeriod,
                            year: year
                        });
                    } else {
                        tileUrl = `https://tm{s}.lapig.iesa.ufg.br/api/layers/${collection.name}/{x}/{y}/{z}?visparam=${currentVisparam}&period=${currentPeriod}&year=${year}`;
                    }
                    
                    // Data fictícia para compatibilidade com a interface
                    const date = `01/07/${year}`;
                    
                    const mapIndex = $scope.maps.length;
                    $scope.maps.push({
                        date: date,
                        year: year,
                        url: tileUrl,
                        bounds: $scope.point.bounds,
                        index: mapIndex,
                        period: currentPeriod,
                        visparam: currentVisparam,
                        collection: collection.name
                    });
                    
                    $scope.mapStates[mapIndex] = {
                        visible: false,
                        loading: false
                    };
                });
            });
            
            console.log(`Generated ${$scope.maps.length} Landsat maps from capabilities for period ${currentPeriod}`);
        };
        
        // Função helper para determinar o sensor Landsat baseado no ano usando collections
        var getLandsatSensor = function(year) {
            // Se não temos capabilities do Landsat ou collections, usar lógica padrão
            if (!$scope.landsatMosaics || !$scope.landsatMosaics[0] || !$scope.landsatMosaics[0].collections) {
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
            var collections = $scope.landsatMosaics[0].collections;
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

        var generateLandsatMapsLegacy = function() {
            var tmsIdList = [];
            $scope.tmsIdListWet = [];
            $scope.tmsIdListDry = [];

            for (var year = $scope.config.initialYear; year <= $scope.config.finalYear; year++) {
                var sattelite = getLandsatSensor(year);

                var tmsId = sattelite + '_' + year + '_' + $scope.period;
                var tmsIdDry = sattelite + '_' + year + '_DRY';
                var tmsIdWet = sattelite + '_' + year + '_WET';

                $scope.tmsIdListDry.push(tmsIdDry);
                $scope.tmsIdListWet.push(tmsIdWet);

                var host = location.host;
                var campaignId = $rootScope.user && $rootScope.user.campaign ? $rootScope.user.campaign._id : localStorage.getItem('currentCampaignId');
                var url = "http://" + host + '/image/' + tmsId + '/' + $scope.point._id + "?campaign=" + campaignId;

                let date = ($scope.point.dates[tmsId]) ? $scope.point.dates[tmsId] : '00/00/' + year;
                if($scope.point.hasOwnProperty('images')){
                    const image = $scope.point['images'].find(img => img.image_index === tmsId);
                    if (image && image.datetime) {
                        date = image.datetime;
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
                
                $scope.mapStates[mapIndex] = {
                    visible: false,
                    loading: false
                };
            }
        };
        
        $scope.onMapVisible = function(index) {
            if (!$scope.mapStates[index] || $scope.mapStates[index].visible) return;
            $scope.mapStates[index].visible = true;
        };

        $scope.getKml = function () {
            var lon = $scope.point.lon;
            var lat = $scope.point.lat;
            var county = $scope.point.county;
            var url = window.location.origin + window.location.pathname;
            $window.open(url + "service/kml?longitude=" + lon + "&latitude=" + lat + "&county=" + county);
        };

        var initCounter = function () {
            $scope.counter = 0;
            counterTimer = $interval(function () {
                $scope.counter = $scope.counter + 1;
            }, 1000);
        };

        var initFormViewVariables = function () {
            $scope.optionYears = [];
            // TKT-000031: iniciar a primeira caixa no começo da série temporal,
            // mantendo comportamento consistente com o inspector padrão.
            $scope.answers = [{
                initialYear: $scope.config.initialYear,
                finalYear: $scope.config.initialYear,
                landUse: $scope.config.landUse[1]
            }];
        };

        $scope.submit = function (index) {
            $scope.showloading = true;
            var filter = {
                "index": index
            };

            $scope.changeClass = function (index) {
                for (var i = index; i < $scope.selectedLandUses.length; i++) {
                    $scope.selectedLandUses[i] = $scope.selectedLandUses[index];
                }
            };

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

            // Atualizar URL com os filtros atuais
            updateUrlWithFilters(filter);
            
            updatedClassConsolidated(filter);
            getClassLandUse(filter);
            landUseFilter(filter);
            usersFilter(filter);
            biomeFilter(filter);
            ufFilter(filter);

            var params = Object.assign({}, filter, { campaignId: $scope.campaign._id });
            $http.post('/service/admin/points/get-point', params).then(function(response) {
                loadPoint(response.data);
            }).catch(function(error) {
                console.error('Error loading point:', error);
                $scope.showloading = false;
            });
            $scope.showloading = false;
        };

        var updatedClassConsolidated = function (callback) {
            $scope.saveClass = function (element) {
                var result = {};
                $scope.objConsolidated = $scope.selectedLandUses;

                result._id = $scope.point._id;
                result.class = $scope.objConsolidated;

                requester._post('admin/points/updatedClassConsolidated', result, function (data) {
                    var aux = 0;
                    var flagError = true;

                    for (var i = 0; i < $scope.objConsolidated.length; i++) {
                        if ($scope.objConsolidated[i] == i18nService.translate('COMMON.NOT_CONSOLIDATED')) {
                            if (flagError)
                                NotificationDialog.error(i18nService.translate('ALERTS.FILL_ALL_FIELDS'));
                            flagError = false;
                        } else {
                            aux++;

                            if (aux == $scope.objConsolidated.length) {
                                $scope.submit(1);
                                $scope.modeEdit = false;
                                $scope.buttonEdit = false;
                            }
                        }
                    }

                    aux = 0;
                });
            };
        };

        var getClassLandUse = function (filter) {
            if (!$scope.campaign || !$scope.campaign._id) {
                console.warn('Campaign not loaded yet, skipping getClassLandUse');
                return;
            }
            $http.get('/service/admin/points/landUses', { params: { campaignId: $scope.campaign._id } }).then(function (response) {
                $scope.getLandUses = response.data;
                $scope.buttonEdit = false;

                $scope.editClass = function (element) {
                    var arrayConsolid = $scope.objConsolidated;
                    $scope.selectedLandUses = [];
                    $scope.modeEdit = true;

                    for (var i = 0; i < arrayConsolid.length; i++) {
                        $scope.selectedLandUses.push(arrayConsolid[i]);
                    }
                    $scope.buttonEdit = true;
                };
            }).catch(function(error) {
                console.error('Error loading land uses:', error);
            });
        };

        var landUseFilter = function (filter) {
            if (!$scope.campaign || !$scope.campaign._id) {
                console.warn('Campaign not loaded yet, skipping landUseFilter');
                return;
            }
            var params = Object.assign({}, filter, { campaignId: $scope.campaign._id });
            $http.get('/service/admin/points/landUses', { params: params }).then(function (response) {
                var landUses = response.data;
                landUses.unshift(i18nService.translate('COMMON.ALL'));
                landUses.push(i18nService.translate('COMMON.NOT_CONSOLIDATED'));

                if (filter.landUse == undefined)
                    filter.landUse = i18nService.translate('COMMON.ALL');

                $scope.selectedLandUse = filter.landUse;
                $scope.landUses = landUses;
            }).catch(function(error) {
                console.error('Error loading land uses:', error);
            });
        };

        var usersFilter = function (filter) {
            if (!$scope.campaign || !$scope.campaign._id) {
                console.warn('Campaign not loaded yet, skipping usersFilter');
                return;
            }
            var params = Object.assign({}, filter, { campaignId: $scope.campaign._id });
            $http.get('/service/admin/points/users', { params: params }).then(function (response) {
                var userNames = response.data;
                userNames.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.userName == undefined)
                    filter.userName = i18nService.translate('COMMON.ALL');

                $scope.selectUserNames = filter.userName;
                $scope.userNames = userNames;
            }).catch(function(error) {
                console.error('Error loading users:', error);
            });
        };

        var biomeFilter = function (filter) {
            if (!$scope.campaign || !$scope.campaign._id) {
                console.warn('Campaign not loaded yet, skipping biomeFilter');
                return;
            }
            var params = Object.assign({}, filter, { campaignId: $scope.campaign._id });
            $http.get('/service/admin/points/biome', { params: params }).then(function (response) {
                var biomes = response.data;
                biomes.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.biome == undefined)
                    filter.biome = i18nService.translate('COMMON.ALL');

                $scope.selectBiomes = filter.biome;
                $scope.biomes = biomes;
            }).catch(function(error) {
                console.error('Error loading biomes:', error);
            });
        };

        var ufFilter = function (filter) {
            if (!$scope.campaign || !$scope.campaign._id) {
                console.warn('Campaign not loaded yet, skipping ufFilter');
                return;
            }
            
            var params = Object.assign({}, filter, { campaignId: $scope.campaign._id });
            $http.get('/service/admin/points/uf', { params: params }).then(function (response) {
                var stateUF = response.data;
                stateUF.unshift(i18nService.translate('COMMON.ALL'));

                if (filter.uf == undefined)
                    filter.uf = i18nService.translate('COMMON.ALL');

                $scope.selectUf = filter.uf;
                $scope.stateUF = stateUF;
            }).catch(function(error) {
                console.error('Error loading UFs:', error);
            });
        };

        var loadPoint = function (data) {
            if (destroyed) return;
            Plotly.purge('LANDSAT');
            Plotly.purge('NDVI');

            if(data.totalPoints === 0){
                console.warn('No points found with current filters');
                if (!data.point) {
                    NotificationDialog.warning(i18nService.translate('ALERTS.NO_UNCONSOLIDATED_POINTS'));
                    return;
                }
            }
            
            if (!data.campaign || data.campaign._id !== $scope.campaign._id ||
                data.point.campaign !== $scope.campaign._id) {
                $scope.showloading = false;
                NotificationDialog.error('O ponto não pertence à campanha selecionada.');
                return;
            }
            $scope.campaign = data.campaign;
            $scope.objConsolidated = data.point.classConsolidated;
            $scope.onSubmission = false;
            $scope.pointLoaded = true;
            $scope.point = data.point;
            var profiles = data.campaign.visParams;
            $scope.mapGridUrl = data.mapGridUrl;
            $scope.stacPilot = null;
            if (data.stacPilot === true && ['landsat', 'sentinel-2'].includes(data.campaign.imageType) && data.campaign.useDynamicMaps === true &&
                data.campaign.imagerySource !== 'bdc' && Array.isArray(profiles) && profiles.length) {
                $scope.stacPilot = {
                    sentinel: data.campaign.imageType === 'sentinel-2',
                    year: data.campaign.finalYear, month: 1, retryAt: 0,
                    profile: profiles.includes($scope.landsatVisparam) ? $scope.landsatVisparam : profiles[0]
                };
            }
            $rootScope.total = data.total;
            $rootScope.count = data.count;
            $rootScope.current = data.current;
            $scope.datesFromService = data.point.dates;
            $scope.timeInspectionPoint = data.point.dataPointTime.slice(-1)[0].totalPointTime * data.point.userName.length;

            initFormViewVariables();
            getCampaignMatadata();

            generateMaps();
            if (!$scope.isChaco && $scope.showTimeseries && !$scope.isStac) {
                createModisChart();
                createModisNdwiChart();
                createLandsatChart();
                createLandsatNdwiChart();
            }
            
            $scope.counter = 0;
            $scope.total = data.totalPoints;
        };

        initCounter();
        
        // Verificar se há um pointId na URL
        var urlParams = $location.search();
        if (urlParams.pointId) {
            // Carregar ponto específico por ID
            $scope.showloading = true;
            requester._post('admin/points/get-point-by-id', {
                pointId: urlParams.pointId
            }, function(data) {
                if (destroyed) return;
                if (data && data.point) {
                    loadPoint(data);
                } else {
                    NotificationDialog.warning('Ponto não encontrado');
                    $scope.submit($scope.currentIndex || 1);
                }
            }, function(error) {
                if (destroyed) return;
                NotificationDialog.error('Erro ao carregar ponto');
                $scope.submit($scope.currentIndex || 1);
            });
        } else {
            // Usar o index da URL se disponível, senão usar 1
            $scope.submit($scope.currentIndex || 1);
        }

        // DESATIVADA em 2026-05-09 — Tier 0 do plano de defesa contra perda de inspeções.
        // O endpoint admin/campaign/correct foi convertido em dry-run no backend
        // (supervisor.js Points.correctCampaignAdmin) porque executava slice destrutivo
        // em userName/inspection, eliminando o trabalho do 2º inspetor em massa.
        // O atalho F10 (binding logo abaixo) está removido. Esta função fica como
        // stub para evitar quebra de qualquer outro caller que ainda a referencie.
        var correctCampain = () => {
            console.warn('correctCampain desativada (Tier 0 - prevenção de perda de inspeções)');
            NotificationDialog.info('Função desativada para evitar perda de inspeções. Contate o suporte se precisar corrigir uma campanha.');
        };

        const getCampaignMatadata = () => {
            $scope.showloading = true;
            requester._get(`admin/dashboard/points-inspection`, {campaignId: $scope.campaign._id}, function (data) {
                $scope.showloading = false;
                $rootScope.campaignFinished = data.pointsInspection === 0 && data.pointsNoComplet === 0;
            });
        };

        // Atalho F10 removido em 2026-05-09 — Tier 0 do plano de defesa.
        // A tecla disparava correctCampain (acima) sem confirmação, executando o
        // endpoint admin/campaign/correct que destruía 2ª inspeção em toda a campanha.
        // Mantido este bloco vazio (sem listener) para deixar registro do que existia.

        $scope.downloadCSVBorda = function() {
            window.open('service/campaign/csv-borda', '_blank');
        };

        $scope.removeInspections = () => {
            if (destroyed || removalPending || !$scope.point) return;
            const pointId = $scope.point._id;
            const pointIndex = $scope.point.index;
            removalPending = true;
            return NotificationDialog.confirm(i18nService.translate('ALERTS.CONFIRM_REMOVE_INSPECTIONS', {pointId: pointId})).then(function(confirmed) {
                if (!confirmed || destroyed) {
                    removalPending = false;
                    return;
                }

                // requester._get encaminha falhas HTTP pelo atributo error do callback.
                const onSuccess = function(data) {
                    removalPending = false;
                    if (destroyed) return;
                    if (data) {
                        NotificationDialog.success(i18nService.translate('ALERTS.INSPECTIONS_REMOVED', {pointId: pointId}));
                        if ($scope.point && $scope.point._id === pointId) $scope.submit(pointIndex);
                    }
                };
                onSuccess.error = function(error) {
                    removalPending = false;
                    if (destroyed) return;
                    NotificationDialog.error(
                        (error && error.error) || i18nService.translate('ALERTS.INSPECTIONS_REMOVE_FAILED', {pointId: pointId})
                    );
                };
                requester._get('admin/campaign/removeInspections?pointId=' + encodeURIComponent(pointId), onSuccess);
            }, function() {
                removalPending = false;
            });
        };

        $scope.hasMosaicForYear = function (year) {
            const y = Number(year);
            if (!Array.isArray($scope.sentinelMosaics)) {
                return false;
            }
            return $scope.sentinelMosaics.some(m =>
                Array.isArray(m.years) && m.years.includes(y)
            );
        };

        // Carregar capabilities unificado
        if (!$scope.isBdc) requester._get('admin/capabilities', function(capabilities) {
            if (destroyed) return;
            $scope.tilesCapabilities = capabilities || [];
            
            if (Array.isArray(capabilities)) {
                // Processar Sentinel
                $scope.sentinelMosaics = capabilities
                    .filter(c => c.satellite === 'sentinel')
                    .map(c => ({
                        name: c.name,
                        years: c.year,
                        periods: c.period,
                        visparams: c.visparam
                    }));
                
                // Processar Landsat
                const landsatCap = capabilities.find(c => c.satellite === 'landsat');
                if (landsatCap && !$scope.isSentinel) {
                    $scope.landsatMosaics = [{
                        name: landsatCap.name,
                        years: landsatCap.year,
                        periods: landsatCap.period,
                        visparams: landsatCap.visparam
                    }];
                    
                    // Armazenar detalhes dos visparams
                    $scope.landsatVisparamDetails = landsatCap.visparam_details || [];
                    
                    // Trigger update dos visparams disponíveis após carregar os detalhes
                    if ($scope.campaignVisParams && $scope.campaignVisParams.length > 0) {
                        $scope.$evalAsync(function() {
                            // Forçar atualização da view
                        });
                    }
                } else {
                    $scope.landsatMosaics = [];
                    $scope.landsatVisparamDetails = [];
                }
            } else {
                $scope.sentinelMosaics = [];
                $scope.landsatMosaics = [];
            }
            if ($scope.pointLoaded) generateMaps();
        });

        $scope.shouldShowProperty = function(key) {
            return $scope.defaultProperties.indexOf(key.toLowerCase()) === -1;
        };
        
        $scope.formatPropertyName = function(key) {
            return key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
        };
        
        $scope.hasCustomProperties = function() {
            if (!$scope.point || !$scope.point.properties) {
                return false;
            }
            
            for (var key in $scope.point.properties) {
                if ($scope.shouldShowProperty(key)) {
                    return true;
                }
            }
            return false;
        };
        
        $scope.openMosaicDialog = function(map, point) {
            AdminPages.go('mosaic-comparison', {
                campaignId: $scope.campaign._id,
                pointId: point._id,
                year: map.year || Number(new Date(map.date).getFullYear()),
                period: $scope.period
            });
        };
    };
    
    // Iniciar carregamento da campanha
    loadCampaignAndInit();
});
