'use strict';

Application.controller('MosaicDialogController', function ($scope, $uibModalInstance, mosaics, map, point, config, tilesCapabilities, period, $injector, $timeout, i18nService) {
    // Inicialização básica
    $scope.tilesCapabilities = tilesCapabilities || [];
    $scope.mosaics = mosaics;
    $scope.map = map;
    $scope.point = point;
    $scope.config = config;
    $scope.year = map.year || new Date(map.date).getFullYear();
    $scope.period = period;

    var bdcBrowser;
    $scope.imagerySource = { right: 'sentinel' };
    var bdcCollection = config.bdcConfig && config.bdcConfig.collection;
    var cbersCollection = typeof bdcCollection === 'string' && bdcCollection.length <= 180 &&
        /^(?:CB\d[A-Z]?|CBERS\d?|mosaic-cbers\d[a-z]?)-[A-Za-z0-9_-]+$(?![\s\S])/.test(bdcCollection);
    $scope.bdcAvailable = config.imagerySource === 'bdc' && config.bdcConfig
        && (['landsat-2', 'S2_L2A-1'].indexOf(bdcCollection) !== -1 || cbersCollection)
        && $injector.has('bdcImageBrowserService');
    if ($scope.bdcAvailable) {
        bdcBrowser = $injector.get('bdcImageBrowserService').create({ pointId: point._id, year: $scope.year }, function (layer) {
            if ($scope.imagerySource.right !== 'bdc') return;
            if (layer) {
                layer.onError = function () { bdcBrowser.failTile(); };
                layer.onLoading = function () { $scope.bdcBrowser.tileLoading = true; };
                layer.onLoaded = function () { $scope.bdcBrowser.tileLoading = false; };
            }
            $scope.rightMapConfig = layer;
            $scope.rightLayerLabel = layer ? 'BDC ' + (layer.datetime || layer.itemId) : 'BDC';
        });
        $scope.bdcBrowser = bdcBrowser.state;
    }
    $scope.changeRightSource = function () {
        if (bdcBrowser) bdcBrowser.suspend();
        $scope.rightMapConfig = null;
        if ($scope.imagerySource.right === 'bdc' && bdcBrowser) bdcBrowser.search(1);
        else doUpdateMapLayers(true);
    };
    $scope.searchBdcImages = function (page) { if (bdcBrowser) bdcBrowser.search(page || 1); };
    $scope.selectBdcImage = function () { if (bdcBrowser) bdcBrowser.select(); };
    $scope.changeBdcComposition = function () { if (bdcBrowser) bdcBrowser.applyProfile(); };
    
    // Timers para debounce
    var updateTimers = {
        month: null,
        visparam: null
    };
    
    // Implementação customizada de swipe
    
    // Estados e configurações
    // Objeto em vez de primitivos: o toggle fica dentro de um ng-if (escopo
    // filho) e o ng-model precisa gravar na mesma referência lida aqui.
    $scope.monthly = {
        enabled: !!(config.stac && config.stac.month),
        month: (config.stac && config.stac.month) || new Date().getMonth() + 1
    };
    
    // Obter AppConfig se disponível
    var tilesUrl = '/api/tiles/xyz/';
    if ($injector.has('AppConfig')) {
        var AppConfig = $injector.get('AppConfig');
        if (AppConfig.tilesApiUrl) {
            tilesUrl = AppConfig.tilesApiUrl + '/xyz/';
        }
    }
    
    // Processar capabilities do Sentinel
    var stacLandsat = config.stac && config.stac.imageType === 'landsat';
    var stacSentinel = config.stac && config.stac.imageType === 'sentinel-2';
    var stacBase = '/service/points/' + encodeURIComponent(point._id) + '/stac/';
    $scope.getVisParams = function() {
        if (stacSentinel) return config.stac.profiles;
        if (!Array.isArray($scope.tilesCapabilities) || !$scope.tilesCapabilities.length) return [];
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'sentinel');
        if (!collection || !collection.visparam) return [];
        return collection.visparam || [];
    };
    $scope.sentinelVisparams = $scope.getVisParams();
    $scope.selectedSentinelVisparam = $scope.sentinelVisparams.length > 0 ? $scope.sentinelVisparams[0] : null;
    
    // Processar capabilities do Landsat
    $scope.getLandsatVisParams = function() {
        if (stacLandsat) return config.stac.profiles;
        if (!$scope.tilesCapabilities || !$scope.tilesCapabilities.length) return [];
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'landsat');
        if (!collection || !collection.visparam) return [];
        return collection.visparam;
    };
    $scope.landsatVisparams = $scope.getLandsatVisParams();
    $scope.selectedLandsatVisparam = $scope.landsatVisparams.length > 0 ? $scope.landsatVisparams[0] : null;
    
    // Obter detalhes dos visparam
    $scope.getVisParamDetails = function() {
        if (!Array.isArray($scope.tilesCapabilities) || !$scope.tilesCapabilities.length) return [];
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'sentinel');
        if (!collection || !collection.visparam_details) return [];
        return collection.visparam_details || [];
    };
    $scope.sentinelVisparamDetails = $scope.getVisParamDetails();
    
    $scope.getLandsatVisParamDetails = function() {
        if (!$scope.tilesCapabilities || !$scope.tilesCapabilities.length) return [];
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'landsat');
        if (!collection || !collection.visparam_details) return [];
        return collection.visparam_details;
    };
    $scope.landsatVisparamDetails = $scope.getLandsatVisParamDetails();
    
    // Funções auxiliares
    $scope.hasSentinelImageForYear = function(year) {
        if (!Array.isArray($scope.tilesCapabilities) || !$scope.tilesCapabilities.length) {
            return false;
        }
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'sentinel');
        if (!collection || !Array.isArray(collection.year)) {
            return false;
        }
        const yearNum = parseInt(year);
        return collection.year.includes(yearNum);
    };

    $scope.hasLandsatImageForYear = function(year) {
        if (!Array.isArray($scope.tilesCapabilities) || !$scope.tilesCapabilities.length) {
            return false;
        }
        const collection = $scope.tilesCapabilities.find(col => col.satellite === 'landsat');
        if (!collection || !Array.isArray(collection.year)) {
            return false;
        }
        const yearNum = parseInt(year);
        return collection.year.includes(yearNum);
    };
    
    $scope.getMonthName = function(monthNumber) {
        var month = parseInt(monthNumber, 10);
        if (!(month >= 1 && month <= 12)) {
            return '';
        }
        return i18nService.translate('MONTHS.' + month);
    };

    function getPeriodLabel(periodCode) {
        return (periodCode === 'DRY' || periodCode === 'WET') ? i18nService.translate('PERIODS.' + periodCode) : periodCode;
    }
    
    $scope.getVisparamDisplayName = function(visparamName, satellite) {
        var details = satellite === 'landsat' ? $scope.landsatVisparamDetails : $scope.sentinelVisparamDetails;
        var detail = details.find(function(vp) {
            return vp.name === visparamName;
        });
        return detail ? detail.display_name : visparamName;
    };

    $scope.getLegend = function(satellite) {
        if (satellite === 'sentinel' && $scope.imagerySource.right === 'bdc') return null;
        var details = satellite === 'landsat' ? $scope.landsatVisparamDetails : $scope.sentinelVisparamDetails;
        var selected = satellite === 'landsat' ? $scope.selectedLandsatVisparam : $scope.selectedSentinelVisparam;
        if (!selected || !Array.isArray(details)) {
            return null;
        }
        var detail = details.find(function(vp) {
            return vp.name === selected;
        });
        var legend = detail && detail.legend;
        if (!legend || !Array.isArray(legend.palette) || legend.palette.length < 2) {
            return null;
        }
        return legend;
    };

    $scope.getLegendGradient = function(legend) {
        if (!legend || !Array.isArray(legend.palette) || legend.palette.length < 2) {
            return '';
        }
        return 'linear-gradient(to right, ' + legend.palette.join(', ') + ')';
    };
    
    
    // Atualizar configurações dos mapas com debounce
    $scope.updateMapLayers = function(updateOnlyRight, isMonthChange) {
        // Se for mudança de mês, aplicar debounce
        if (isMonthChange) {
            // Cancelar timer anterior se existir
            if (updateTimers.month) {
                $timeout.cancel(updateTimers.month);
            }
            
            // Criar novo timer com delay
            updateTimers.month = $timeout(function() {
                doUpdateMapLayers(updateOnlyRight);
                updateTimers.month = null;
            }, 300); // 300ms de delay
            
            return;
        }
        
        // Para outras mudanças, atualizar imediatamente
        doUpdateMapLayers(updateOnlyRight);
    };
    
    function doUpdateMapLayers(updateOnlyRight) {
        // Configuração da camada esquerda (Landsat) - só atualizar se não for updateOnlyRight
        if (!updateOnlyRight) {
            if ($scope.hasLandsatImageForYear($scope.year) && $scope.selectedLandsatVisparam) {
                $scope.leftMapConfig = {
                    source: stacLandsat ? 'stac' : undefined,
                    baseUrl: stacLandsat ? stacBase : undefined,
                    collection: 'landsat',
                    period: stacLandsat && config.stac.month ? 'MONTH' : $scope.period,
                    month: stacLandsat ? config.stac.month : null,
                    year: $scope.year,
                    visparam: $scope.selectedLandsatVisparam,
                    attribution: 'Landsat ' + $scope.year,
                    bounds: $scope.map.bounds
                };
                $scope.leftLayerLabel = 'Landsat ' + $scope.year + ' - ' + (stacLandsat && config.stac.month ? $scope.getMonthName(config.stac.month) : getPeriodLabel($scope.period));
            } else {
                $scope.leftMapConfig = null;
                $scope.leftLayerLabel = i18nService.translate('MOSAIC.LANDSAT_UNAVAILABLE');
            }
        }
        
        if ($scope.imagerySource.right === 'bdc') return;

        // Configuração da camada direita (Sentinel)
        if ($scope.hasSentinelImageForYear($scope.year) && $scope.selectedSentinelVisparam) {
            var sentinelPeriod = $scope.monthly.enabled ? 'MONTH' : $scope.period;
            var sentinelMonth = $scope.monthly.enabled ? $scope.monthly.month : null;
            
            $scope.rightMapConfig = {
                source: stacSentinel ? 'stac' : undefined,
                baseUrl: stacSentinel ? stacBase : undefined,
                collection: 's2_harmonized',
                period: sentinelPeriod,
                year: $scope.year,
                visparam: $scope.selectedSentinelVisparam,
                month: sentinelMonth,
                attribution: 'Sentinel-2 ' + $scope.year,
                bounds: $scope.map.bounds
            };
            
            if ($scope.monthly.enabled) {
                $scope.rightLayerLabel = 'Sentinel ' + $scope.year + ' - ' + $scope.getMonthName($scope.monthly.month);
            } else {
                $scope.rightLayerLabel = 'Sentinel ' + $scope.year + ' - ' + getPeriodLabel($scope.period);
            }
        } else {
            $scope.rightMapConfig = null;
            $scope.rightLayerLabel = i18nService.translate('MOSAIC.SENTINEL_UNAVAILABLE');
        }
    }
    
    // Funções para seleção de visparam com botões
    $scope.selectLandsatVisparam = function(visparam) {
        if ($scope.selectedLandsatVisparam !== visparam) {
            // Cancelar timer anterior se existir
            if (updateTimers.visparam) {
                $timeout.cancel(updateTimers.visparam);
            }
            
            $scope.selectedLandsatVisparam = visparam;
            
            // Aplicar pequeno delay para evitar mudanças muito rápidas
            updateTimers.visparam = $timeout(function() {
                $scope.updateMapLayers(false); // Atualizar ambas as camadas
                updateTimers.visparam = null;
            }, 150);
        }
    };
    
    $scope.selectSentinelVisparam = function(visparam) {
        if ($scope.selectedSentinelVisparam !== visparam) {
            // Cancelar timer anterior se existir
            if (updateTimers.visparam) {
                $timeout.cancel(updateTimers.visparam);
            }
            
            $scope.selectedSentinelVisparam = visparam;
            
            // Aplicar pequeno delay para evitar mudanças muito rápidas
            updateTimers.visparam = $timeout(function() {
                $scope.updateMapLayers(true); // Atualizar apenas a camada direita
                updateTimers.visparam = null;
            }, 150);
        }
    };
    
    // Função auxiliar para verificar se um visparam está selecionado
    $scope.isLandsatVisparamSelected = function(visparam) {
        return $scope.selectedLandsatVisparam === visparam;
    };
    
    $scope.isSentinelVisparamSelected = function(visparam) {
        return $scope.selectedSentinelVisparam === visparam;
    };
    
    // Inicializar as camadas
    $scope.updateMapLayers();
    
    // Fechar modal
    $scope.close = function() {
        if (bdcBrowser) bdcBrowser.dispose();
        // Cancelar timers pendentes
        if (updateTimers.month) {
            $timeout.cancel(updateTimers.month);
        }
        if (updateTimers.visparam) {
            $timeout.cancel(updateTimers.visparam);
        }
        
        $uibModalInstance.dismiss('cancel');
    };
    
    // Limpar timers quando o scope for destruído
    $scope.$on('$destroy', function() {
        if (bdcBrowser) bdcBrowser.dispose();
        if (updateTimers.month) {
            $timeout.cancel(updateTimers.month);
        }
        if (updateTimers.visparam) {
            $timeout.cancel(updateTimers.visparam);
        }
    });
});