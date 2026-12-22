'use strict';

// Função global para gerenciar conexão socket única
window.getAdminSocket = function() {
    if (!window.adminSocket || !window.adminSocket.connected) {
        // Creating new global socket connection...
        try {
            window.adminSocket = io('/', {
                transports: ['websocket'],
                forceNew: false,
                reconnection: true,
                timeout: 15000,
                reconnectionAttempts: 3,
                reconnectionDelay: 3000,
                autoConnect: true
            });
            
            // Event listeners globais para debug
            window.adminSocket.on('connect', function() {
                // Global socket connected
            });
            
            window.adminSocket.on('disconnect', function() {
                // Global socket disconnected
            });
            
            window.adminSocket.on('connect_error', function(error) {
                console.error('Erro na conexão socket global:', error);
            });
            
            window.adminSocket.on('reconnect', function(attemptNumber) {
                // Global socket reconnected after attempts
            });
            
        } catch (error) {
            console.error('Erro ao criar socket global:', error);
            window.adminSocket = io({ transports: ['websocket'] });
        }
    } else {
        // Reusing existing global socket
    }
    return window.adminSocket;
};

// Controllers dos modais (adaptados para admin)
Application.controller('AdminGeoJSONUploadModalController', function ($scope, $uibModalInstance, $http, $location, campaignId, NotificationDialog) {
    $scope.file = null;
    var destroyed = false;
    var progressTimer = null;
    var activeReader = null;

    $scope.$on('$destroy', function() {
        destroyed = true;
        clearInterval(progressTimer);
        if (activeReader && activeReader.readyState === 1) activeReader.abort();
        activeReader = null;
    });
    
    // Progresso do upload
    $scope.uploadProgress = {
        isUploading: false,
        isCompleted: false,
        success: false,
        progress: 0,
        processedCount: 0,
        errorCount: 0,
        totalFeatures: 0,
        filename: '',
        startTime: null,
        elapsedTime: null,
        duration: 0,
        properties: [],
        error: null,
        result: null
    };
    
    $scope.setFile = function(element) {
        $scope.$apply(function() {
            $scope.file = element.files[0];
        });
    };
    
    // Função para simular progresso durante a request
    function simulateProgress() {
        var startTime = Date.now();
        var progressInterval = setInterval(function() {
            $scope.$apply(function() {
                var elapsed = Date.now() - startTime;
                $scope.uploadProgress.elapsedTime = Math.floor(elapsed / 1000) + 's';
                
                // Simular progresso de 0 a 90% baseado no tempo (crescimento logarítmico)
                var progress = Math.min(90, Math.floor(30 * Math.log(elapsed / 1000 + 1)));
                $scope.uploadProgress.progress = progress;
            });
        }, 500);
        
        progressTimer = progressInterval;
        return progressInterval;
    }
    
    // Payload do último envio — preservado para que o reenvio deliberado após
    // uma recusa por duplicidade não obrigue o administrador a selecionar o
    // arquivo novamente.
    var lastPayload = null;

    // Recibo do upload anterior, devolvido pelo backend (HTTP 409) quando o
    // mesmo arquivo é reenviado para a mesma campanha. Alimenta o painel de
    // aviso e o botão de reenvio deliberado.
    $scope.duplicate = null;

    function handleUploadSuccess(response, progressInterval) {
        clearInterval(progressInterval);
        if (destroyed) return;

        $scope.uploadProgress.isUploading = false;
        $scope.uploadProgress.isCompleted = true;
        $scope.uploadProgress.progress = 100;

        if (response.data.success) {
            $scope.uploadProgress.success = true;
            $scope.uploadProgress.result = response.data;
            $scope.uploadProgress.processedCount = response.data.processedCount || 0;
            $scope.uploadProgress.errorCount = response.data.errorCount || 0;
            $scope.uploadProgress.totalFeatures = response.data.totalFeatures || 0;
            $scope.uploadProgress.duration = response.data.duration || 0;
            $scope.uploadProgress.properties = response.data.properties || [];
        } else {
            $scope.uploadProgress.success = false;
            $scope.uploadProgress.error = response.data.error || 'Erro desconhecido';
        }
    }

    function handleUploadError(error, progressInterval) {
        clearInterval(progressInterval);
        if (destroyed) return;

        $scope.uploadProgress.isUploading = false;
        $scope.uploadProgress.isCompleted = true;
        $scope.uploadProgress.success = false;
        $scope.uploadProgress.progress = 100;

        if (error.status === 401) {
            $uibModalInstance.dismiss('unauthorized');
            $location.path('/admin/login');
            return;
        }

        var errorMessage = 'Erro de conexão';

        if (error.status === 409) {
            // Arquivo já importado nesta campanha: o backend recusou o reenvio
            // ANTES de inserir qualquer ponto e devolveu o recibo do upload
            // original, para que o administrador saiba o que já entrou.
            $scope.duplicate = error.data || null;
            errorMessage = (error.data && error.data.error) || 'Este arquivo já foi importado nesta campanha';
        } else if (error.status === 413) {
            errorMessage = 'Arquivo muito grande. Limite máximo: 100MB';
        } else if (error.status === 400) {
            errorMessage = (error.data && error.data.error) || 'Dados inválidos na requisição';
        } else if (error.status === 0) {
            errorMessage = 'Erro de conexão - verifique sua internet ou se o servidor está disponível';
        } else if (error.status >= 500) {
            errorMessage = 'Erro interno do servidor';
        } else if (error.data && error.data.error) {
            errorMessage = error.data.error;
        }

        $scope.uploadProgress.error = errorMessage;
    }

    function sendUpload(payload) {
        if (destroyed) return;
        lastPayload = payload;

        $scope.duplicate = null;
        $scope.uploadProgress.isUploading = true;
        $scope.uploadProgress.isCompleted = false;
        $scope.uploadProgress.success = false;
        $scope.uploadProgress.error = null;
        $scope.uploadProgress.filename = payload.filename;
        $scope.uploadProgress.startTime = new Date();
        $scope.uploadProgress.progress = 0;

        var progressInterval = simulateProgress();

        $http.post('/api/campaigns/upload-geojson', payload, {
            timeout: 600000, // 10 minutos
            headers: {
                'Content-Type': 'application/json'
            }
        }).then(function(response) {
            handleUploadSuccess(response, progressInterval);
        }, function(error) {
            handleUploadError(error, progressInterval);
        });
    }

    $scope.upload = function() {
        if (destroyed || $scope.uploadProgress.isUploading) return;
        if (!$scope.file) {
            NotificationDialog.warning('Selecione um arquivo GeoJSON ou ZIP');
            return;
        }

        var file = $scope.file;
        var isZipFile = file.name.toLowerCase().endsWith('.zip');
        var reader = new FileReader();
        activeReader = reader;

        // Estado inicial dentro do digest do clique, para o painel de progresso
        // aparecer imediatamente (a leitura do arquivo é assíncrona).
        $scope.uploadProgress.isUploading = true;
        $scope.uploadProgress.isCompleted = false;
        $scope.uploadProgress.filename = file.name;
        $scope.uploadProgress.startTime = new Date();
        $scope.uploadProgress.progress = 0;

        reader.onload = function(e) {
            if (destroyed) return;
            // Callback do FileReader roda fora do digest do Angular.
            $scope.$apply(function() {
                if (isZipFile) {
                    sendUpload({
                        campaignId: campaignId,
                        zipContent: e.target.result.split(',')[1], // remove o prefixo data:...;base64,
                        filename: file.name,
                        isZip: true
                    });
                } else {
                    sendUpload({
                        campaignId: campaignId,
                        geojsonContent: e.target.result,
                        filename: file.name
                    });
                }
            });
        };

        reader.onerror = function() {
            if (destroyed) return;
            $scope.$apply(function() {
                $scope.uploadProgress.isUploading = false;
                $scope.uploadProgress.isCompleted = true;
                $scope.uploadProgress.success = false;
                $scope.uploadProgress.error = 'Erro ao ler o arquivo';
            });
        };

        if (isZipFile) {
            // ZIP é enviado em base64.
            reader.readAsDataURL(file);
        } else {
            reader.readAsText(file);
        }
    };

    // Reenvio deliberado após a recusa por duplicidade. O backend grava o recibo
    // com `forced: true`, preservando o histórico dos dois envios.
    $scope.forceUpload = function() {
        if (!lastPayload || destroyed || $scope.uploadProgress.isUploading) return;

        var forced = {};
        Object.keys(lastPayload).forEach(function(key) {
            forced[key] = lastPayload[key];
        });
        forced.force = true;

        sendUpload(forced);
    };
    
    $scope.close = function() {
        $uibModalInstance.close({
            success: true,
            message: `Upload concluído: ${$scope.uploadProgress.processedCount} pontos processados`
        });
    };
    
    $scope.cancel = function() {
        $uibModalInstance.dismiss('cancel');
    };
});

Application.controller('AdminCampaignPointsModalController', function ($scope, $uibModalInstance, $http, $location, AdminPages, campaign, NotificationDialog) {
    $scope.campaign = campaign;
    var destroyed = false;
    var previewCriteria = null;
    $scope.$on('$destroy', function() { destroyed = true; });

    function confirmRemovalAction(message, action) {
        if (destroyed || $scope.removalLoading) return;
        $scope.removalLoading = true;
        return NotificationDialog.confirm(message, 'Confirmar Remoção').then(function(confirmed) {
            if (!confirmed || destroyed) return;
            return action();
        }).finally(function() { $scope.removalLoading = false; });
    }
    $scope.points = [];
    $scope.filteredPoints = null;
    $scope.loading = false;
    $scope.currentPage = 1;
    $scope.pageSize = '10';
    $scope.totalPoints = 0;
    $scope.searchId = '';
    $scope.Math = Math;
    
    // Tab management
    $scope.activeTab = 'filters';
    $scope.itemsPerPage = 10;
    $scope.totalPages = 1;
    
    // Advanced filters state
    $scope.showAdvancedFilters = false;
    $scope.filters = {
        pointId: '',
        status: '',
        user: '',
        biome: '',
        uf: '',
        county: '',
        edited: '', // TKT-000012: '', 'true' ou 'false'
        minInspections: null,
        maxInspections: null,
        // TKT-000011: '', 'true' (somente aberta), 'any' (inclui resolvidas),
        // 'false' (somente sem dúvida).
        hasDoubt: ''
    };

    // TKT-000011: resumo agregado (open/resolved/total) das dúvidas da
    // campanha, alimentado por GET /api/campaigns/:id/doubts/summary.
    $scope.doubtSummary = { open: 0, resolved: 0, total: 0 };
    
    // Available filter options
    $scope.availableUsers = [];
    $scope.availableBiomes = [];
    $scope.availableUfs = [];
    $scope.availableCounties = [];
    
    // Inspection viewer state
    $scope.showInspectionViewer = false;
    $scope.selectedInspector = '';
    $scope.inspectorsList = [];
    $scope.inspectorStats = {};
    $scope.inspectorPoints = [];
    
    // Inspection remover state
    $scope.showInspectionRemover = false;
    $scope.removalCriteria = {
        type: '',
        user: '',
        pointId: ''
    };
    $scope.removalPreview = [];
    // Resumo devolvido pelo servidor na pré-visualização (dryRun). Enquanto for
    // nulo, a confirmação da remoção fica bloqueada.
    $scope.removalSummary = null;
    $scope.removalReason = '';
    $scope.removalLoading = false;
    
    // Selection state
    $scope.selectAll = false;
    $scope.selectedPoints = [];
    
    // Tab management
    $scope.activeTab = 'filters';
    
    $scope.setActiveTab = function(tab) {
        $scope.activeTab = tab;
    };
    
    $scope.loadPoints = function() {
        $scope.loading = true;
        let url = `/api/campaigns/${campaign._id}/points?limit=${$scope.pageSize}&page=${$scope.currentPage}&includeInspections=true`;
        
        // Se há busca por ID, adicionar ao query
        if ($scope.searchId && $scope.searchId.trim()) {
            url += `&search=${encodeURIComponent($scope.searchId.trim())}`;
        }
        
        // Adicionar filtros avançados ao query
        if ($scope.hasActiveFilters()) {
            if ($scope.filters.pointId && $scope.filters.pointId.trim()) {
                url += `&pointId=${encodeURIComponent($scope.filters.pointId.trim())}`;
            }
            if ($scope.filters.status) {
                url += `&status=${encodeURIComponent($scope.filters.status)}`;
            }
            if ($scope.filters.user) {
                url += `&user=${encodeURIComponent($scope.filters.user)}`;
            }
            if ($scope.filters.biome) {
                url += `&biome=${encodeURIComponent($scope.filters.biome)}`;
            }
            if ($scope.filters.uf) {
                url += `&uf=${encodeURIComponent($scope.filters.uf)}`;
            }
            if ($scope.filters.county) {
                url += `&county=${encodeURIComponent($scope.filters.county)}`;
            }
            // TKT-000012: filtro por estado de edição pelo supervisor
            if ($scope.filters.edited === 'true' || $scope.filters.edited === 'false') {
                url += `&edited=${$scope.filters.edited}`;
            }
            if ($scope.filters.minInspections !== null && $scope.filters.minInspections !== undefined) {
                url += `&minInspections=${$scope.filters.minInspections}`;
            }
            if ($scope.filters.maxInspections !== null && $scope.filters.maxInspections !== undefined) {
                url += `&maxInspections=${$scope.filters.maxInspections}`;
            }
            // TKT-000011: repassar filtro de dúvidas ao backend.
            if ($scope.filters.hasDoubt) {
                url += `&hasDoubt=${encodeURIComponent($scope.filters.hasDoubt)}`;
            }
            // Include required inspections for status filtering
            url += `&numInspec=${campaign.numInspec}`;
        }
        
        $http.get(url).then(function(response) {
            $scope.points = response.data.points;
            $scope.totalPoints = response.data.total;
            $scope.loading = false;
            
            // Pre-calculate computed values to avoid digest cycles
            $scope.points.forEach(function(point) {
                const inspectionCount = point.userName ? point.userName.length : 0;
                point._inspectionCount = inspectionCount;
                point._progress = Math.min(100, (inspectionCount / campaign.numInspec) * 100);
                
                if (inspectionCount >= campaign.numInspec) {
                    point._statusClass = 'completed';
                    point._statusText = 'Completo';
                } else if (inspectionCount > 0) {
                    point._statusClass = 'in-progress';
                    point._statusText = 'Em andamento';
                } else {
                    point._statusClass = 'not-started';
                    point._statusText = 'Não iniciado';
                }
            });
            
            // Load filter options
            $scope.loadFilterOptions();
            
            // Reset filtered points quando usando filtros backend
            $scope.filteredPoints = null;
        }, function(error) {
            console.error('Error loading points:', error);
            $scope.loading = false;
            if (error.status === 401) {
                $uibModalInstance.dismiss('unauthorized');
                $location.path('/admin/login');
            }
        });
    };
    
    // Load filter options from current points
    $scope.loadFilterOptions = function() {
        const users = new Set();
        const biomes = new Set();
        const ufs = new Set();
        const counties = new Set();
        
        $scope.points.forEach(function(point) {
            if (point.userName && point.userName.length > 0) {
                point.userName.forEach(user => users.add(user));
            }
            if (point.biome) biomes.add(point.biome);
            if (point.uf) ufs.add(point.uf);
            if (point.county) counties.add(point.county);
        });
        
        $scope.availableUsers = Array.from(users).sort();
        $scope.availableBiomes = Array.from(biomes).sort();
        $scope.availableUfs = Array.from(ufs).sort();
        $scope.availableCounties = Array.from(counties).sort();
        
        // Load inspectors list
        $scope.loadInspectorsList();
    };
    
    // Load inspectors statistics
    $scope.loadInspectorsList = function() {
        const inspectorStats = {};
        
        $scope.points.forEach(function(point) {
            if (point.userName && point.userName.length > 0) {
                point.userName.forEach(function(user) {
                    if (!inspectorStats[user]) {
                        inspectorStats[user] = {
                            name: user,
                            inspectionCount: 0,
                            uniquePoints: new Set(),
                            totalTime: 0,
                            inspections: []
                        };
                    }
                    inspectorStats[user].inspectionCount++;
                    inspectorStats[user].uniquePoints.add(point._id);
                    
                    // Add inspection details if available
                    if (point.inspections) {
                        point.inspections.forEach(function(inspection) {
                            if (inspection.user === user) {
                                inspectorStats[user].inspections.push({
                                    pointId: point._id,
                                    lat: point.lat,
                                    lon: point.lon,
                                    county: point.county,
                                    inspectionDate: inspection.date,
                                    inspectionTime: inspection.time,
                                    landUseClasses: inspection.form ? inspection.form.map(f => f.landUse) : []
                                });
                                if (inspection.time) {
                                    inspectorStats[user].totalTime += inspection.time;
                                }
                            }
                        });
                    }
                });
            }
        });
        
        $scope.inspectorsList = Object.values(inspectorStats).map(function(stats) {
            return {
                name: stats.name,
                inspectionCount: stats.inspectionCount,
                uniquePoints: stats.uniquePoints.size,
                averageTime: stats.totalTime > 0 ? Math.round(stats.totalTime / stats.inspectionCount) : 0,
                inspections: stats.inspections
            };
        }).sort((a, b) => b.inspectionCount - a.inspectionCount);
    };
    
    // Toggle functions
    $scope.toggleAdvancedFilters = function() {
        $scope.showAdvancedFilters = !$scope.showAdvancedFilters;
        if (!$scope.showAdvancedFilters) {
            $scope.clearAllFilters();
        }
    };
    
    $scope.toggleInspectionViewer = function() {
        $scope.showInspectionViewer = !$scope.showInspectionViewer;
    };
    
    $scope.toggleInspectionRemover = function() {
        $scope.showInspectionRemover = !$scope.showInspectionRemover;
    };
    
    // Filter functions
    $scope.applyFilters = function() {
        // Reset pagination to first page when applying filters
        $scope.currentPage = 1;
        
        // Trigger backend reload with filters
        $scope.loadPoints();
    };
    
    $scope.clearAllFilters = function() {
        $scope.filters = {
            pointId: '',
            status: '',
            user: '',
            biome: '',
            uf: '',
            county: '',
            edited: '', // TKT-000012
            minInspections: null,
            maxInspections: null,
            hasDoubt: ''
        };
        $scope.filteredPoints = null;

        // Reset pagination and reload from backend
        $scope.currentPage = 1;
        $scope.loadPoints();
    };

    $scope.hasActiveFilters = function() {
        return !!(
            $scope.filters.pointId ||
            $scope.filters.status ||
            $scope.filters.user ||
            $scope.filters.biome ||
            $scope.filters.uf ||
            $scope.filters.county ||
            $scope.filters.edited || // TKT-000012
            $scope.filters.minInspections !== null ||
            $scope.filters.maxInspections !== null ||
            // TKT-000011
            $scope.filters.hasDoubt
        );
    };

    // TKT-000011: carrega o resumo agregado de dúvidas da campanha.
    // Usado para alimentar o stat-card "Dúvidas abertas" do modal.
    $scope.loadDoubtSummary = function() {
        $http.get(`/api/campaigns/${campaign._id}/doubts/summary`).then(function(response) {
            if (response && response.data) {
                $scope.doubtSummary = {
                    open: response.data.open || 0,
                    resolved: response.data.resolved || 0,
                    total: response.data.total || 0
                };
            }
        }, function() {
            // Falha silenciosa: se o endpoint não estiver disponível, mantém 0.
            $scope.doubtSummary = { open: 0, resolved: 0, total: 0 };
        });
    };
    
    // Inspection viewer functions
    $scope.loadInspectorDetails = function() {
        if (!$scope.selectedInspector) {
            $scope.inspectorStats = {};
            $scope.inspectorPoints = [];
            return;
        }
        
        const inspector = $scope.inspectorsList.find(i => i.name === $scope.selectedInspector);
        if (inspector) {
            $scope.inspectorStats = {
                totalInspections: inspector.inspectionCount,
                uniquePoints: inspector.uniquePoints,
                averageTime: inspector.averageTime
            };
            $scope.inspectorPoints = inspector.inspections;
        }
    };
    
    // Inspection removal functions
    $scope.isRemovalCriteriaValid = function() {
        if (!$scope.removalCriteria.type) return false;
        
        switch ($scope.removalCriteria.type) {
            case 'by_user':
                return !!$scope.removalCriteria.user;
            case 'by_point':
                return !!$scope.removalCriteria.pointId;
            case 'incomplete_only':
                return true;
            default:
                return false;
        }
    };
    
    $scope.previewRemoval = function() {
        if (destroyed || $scope.removalLoading) return;
        if (!$scope.isRemovalCriteriaValid()) {
            NotificationDialog.warning('Preencha o critério de remoção antes de pré-visualizar.');
            return;
        }

        // A pré-visualização é calculada pelo servidor, com dryRun, sobre a
        // campanha inteira. Antes era calculada aqui, apenas sobre a página de
        // pontos carregada, divergindo do que seria de fato removido.
        $scope.removalLoading = true;
        previewCriteria = null;
        var criteria = angular.copy($scope.removalCriteria);
        return $http.post(`/api/campaigns/${campaign._id}/remove-inspections`, {
            criteria: criteria,
            dryRun: true
        }).then(function(response) {
            $scope.removalLoading = false;
            if (destroyed) return;
            previewCriteria = criteria;
            $scope.removalPreview = response.data.preview || [];
            $scope.removalSummary = {
                pointsAffected: response.data.pointsAffected || 0,
                inspectionsAffected: response.data.inspectionsAffected || 0
            };
            if ($scope.removalSummary.pointsAffected === 0) {
                NotificationDialog.info('Nenhuma inspeção corresponde ao critério selecionado.');
            }
        }, function(error) {
            $scope.removalLoading = false;
            if (destroyed) return;
            $scope.removalPreview = [];
            $scope.removalSummary = null;
            NotificationDialog.error('Erro ao pré-visualizar a remoção: ' + ((error.data && error.data.error) || 'Erro desconhecido'));
        });
    };
    
    $scope.confirmRemoval = function() {
        if (destroyed || $scope.removalLoading) return;
        if (!$scope.removalSummary || $scope.removalSummary.pointsAffected === 0) {
            NotificationDialog.warning('Execute a pré-visualização antes de confirmar a remoção.');
            return;
        }
        if (!$scope.removalReason || $scope.removalReason.trim().length < 10) {
            NotificationDialog.warning('Informe o motivo da remoção (mínimo de 10 caracteres). Ele fica registrado na auditoria.');
            return;
        }

        if (!previewCriteria || !angular.equals(previewCriteria, $scope.removalCriteria)) {
            NotificationDialog.warning('O critério mudou. Execute a pré-visualização novamente.');
            return;
        }
        const criteria = angular.copy(previewCriteria);
        const reason = $scope.removalReason;
        const resumo = $scope.removalSummary;
        return confirmRemovalAction(
            `Confirma a remoção de ${resumo.inspectionsAffected} inspeções em ${resumo.pointsAffected} pontos?`,
            function() {
                return $http.post(`/api/campaigns/${campaign._id}/remove-inspections`, {
                    criteria: criteria,
                    reason: reason
                }).then(function(response) {
                    if (destroyed) return;
                    NotificationDialog.success(`${response.data.removedCount} inspeções removidas em ${response.data.pointsAffected} pontos.`);
                    if (response.data.errors && response.data.errors.length > 0) {
                        NotificationDialog.warning(`${response.data.errors.length} pontos não puderam ser alterados. Consulte os logs do servidor.`);
                    }
                    $scope.removalPreview = [];
                    $scope.removalSummary = null;
                    $scope.loadPoints();
                }, function(error) {
                    if (destroyed) return;
                    NotificationDialog.error('Erro ao remover inspeções: ' + ((error.data && error.data.error) || 'Erro desconhecido'));
                });
            }
        );
    };
    
    // Selection functions
    $scope.toggleSelectAll = function() {
        $scope.points.forEach(function(point) {
            point.selected = $scope.selectAll;
        });
        $scope.updateSelection();
    };
    
    $scope.updateSelection = function() {
        $scope.selectedPoints = $scope.points.filter(point => point.selected);
        $scope.selectAll = $scope.selectedPoints.length === $scope.points.length && $scope.points.length > 0;
    };
    
    // Utility functions
    $scope.getInspectionBadgeClass = function(count, required) {
        count = count || 0;
        required = required || 0;
        if (count >= required) return 'badge-success';
        if (count > 0) return 'badge-warning';
        return 'badge-default';
    };
    
    // Safe function to get inspection count
    $scope.getInspectionCount = function(point) {
        return point && point.userName ? point.userName.length : 0;
    };
    
    // Point action functions
    $scope.deleteCampaignPoint = function(point) {
        rememberPoints();
        AdminPages.go('campaign-point-mutations', { campaignId: campaign._id, action: 'delete', pointId: point._id });
    };

    $scope.viewPointDetails = function(point) {
        rememberPoints();
        AdminPages.go('point-details', { campaignId: campaign._id, pointId: point._id });
    };
    
    $scope.editPointInspections = function(point) {
        rememberPoints();
        AdminPages.go('point-inspections', { campaignId: campaign._id, pointId: point._id });
    };
    
    // O motivo é obrigatório: fica gravado em points_audit junto do snapshot
    // anterior, e é o que permite reverter a remoção depois.
    function pedirMotivo(mensagem) {
        return NotificationDialog.prompt(mensagem, 'Motivo da Remoção').then(function(motivo) {
            if (motivo === null || motivo === undefined) {
                return null;
            }
            if (String(motivo).trim().length < 10) {
                NotificationDialog.warning('O motivo deve ter ao menos 10 caracteres.');
                return null;
            }
            return String(motivo).trim();
        });
    }
    
    $scope.removePointInspections = function(point) {
        const pointId = point._id;
        return confirmRemovalAction(`Tem certeza que deseja remover todas as inspeções do ponto ${pointId}?`, function() {
            return pedirMotivo(`Informe o motivo da remoção das inspeções do ponto ${pointId}:`).then(function(reason) {
                if (!reason || destroyed) return;
                return $http.delete(`/api/campaigns/${campaign._id}/points/${pointId}/inspections`, {
                    params: { reason: reason }
                }).then(function(response) {
                    if (destroyed) return;
                    if (response.data.success) {
                        NotificationDialog.success(`${response.data.removedCount} inspeções removidas do ponto ${pointId}.`);
                        $scope.loadPoints();
                    } else {
                        NotificationDialog.error('Erro ao remover inspeções: ' + response.data.error);
                    }
                }, function(error) {
                    if (!destroyed) NotificationDialog.error('Erro ao remover inspeções: ' + ((error.data && error.data.error) || 'Erro desconhecido'));
                });
            });
        });
    };

    // Bulk actions
    $scope.bulkEditInspections = function() {
        NotificationDialog.info('Funcionalidade de edição em lote será implementada em breve');
    };
    
    $scope.bulkRemoveInspections = function() {
        const pointIds = $scope.selectedPoints.map(function(point) { return point._id; });
        if (!pointIds.length) return;
        return confirmRemovalAction(`Tem certeza que deseja remover as inspeções de ${pointIds.length} pontos selecionados?`, function() {
            return pedirMotivo(`Informe o motivo da remoção das inspeções de ${pointIds.length} pontos:`).then(function(reason) {
                if (!reason || destroyed) return;
                return $http.post(`/api/campaigns/${campaign._id}/bulk-remove-inspections`, {
                    pointIds: pointIds,
                    reason: reason
                }).then(function(response) {
                    if (destroyed) return;
                    if (response.data.success) {
                        NotificationDialog.success(`${response.data.removedCount} inspeções removidas em ${response.data.pointsAffected} pontos.`);
                        if (response.data.errors && response.data.errors.length > 0) {
                            NotificationDialog.warning(`${response.data.errors.length} pontos não puderam ser alterados.`);
                        }
                        $scope.loadPoints();
                    } else {
                        NotificationDialog.error('Erro na remoção em lote: ' + response.data.error);
                    }
                }, function(error) {
                    if (!destroyed) NotificationDialog.error('Erro na remoção em lote: ' + ((error.data && error.data.error) || 'Erro desconhecido'));
                });
            });
        });
    };

    $scope.exportSelectedPoints = function() {
        const pointsToExport = $scope.selectedPoints.length > 0 ? $scope.selectedPoints : $scope.points;
        
        let csv = 'ID,Latitude,Longitude,Bioma,UF,Município,Inspeções,Status,Usuários\n';
        pointsToExport.forEach(function(point) {
            const inspectionCount = point.userName ? point.userName.length : 0;
            const status = inspectionCount >= campaign.numInspec ? 'Completo' : 
                          inspectionCount > 0 ? 'Em andamento' : 'Não iniciado';
            const users = point.userName ? point.userName.join(';') : '';
            
            csv += `${point._id},${point.lat},${point.lon},${point.biome || ''},${point.uf || ''},${point.county || ''},${inspectionCount},${status},"${users}"\n`;
        });
        
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `pontos_campanha_${campaign._id}_${new Date().toISOString().split('T')[0]}.csv`;
        link.click();
    };
    
    // Original functions
    $scope.searchPoints = function() {
        $scope.currentPage = 1;
        $scope.loadPoints();
    };
    
    $scope.clearSearch = function() {
        $scope.searchId = '';
        $scope.currentPage = 1;
        $scope.loadPoints();
    };
    
    $scope.changePageSize = function() {
        $scope.currentPage = 1;
        $scope.loadPoints();
    };
    
    // Pagination functions
    $scope.goToPage = function(page) {
        const totalPages = Math.ceil($scope.totalPoints / $scope.pageSize);
        if (page >= 1 && page <= totalPages) {
            $scope.currentPage = page;
            $scope.loadPoints();
        }
    };
    
    $scope.getPages = function() {
        const totalPages = Math.ceil($scope.totalPoints / $scope.pageSize);
        const pages = [];
        const current = $scope.currentPage;
        
        const start = Math.max(1, current - 2);
        const end = Math.min(totalPages, current + 2);
        
        for (let i = start; i <= end; i++) {
            pages.push(i);
        }
        
        return pages;
    };
    
    $scope.getTotalPages = function() {
        return Math.ceil($scope.totalPoints / $scope.pageSize) || 1;
    };
    
    // Selection functions for the table
    $scope.toggleSelectAll = function() {
        $scope.selectedPoints = [];
        if ($scope.selectAll) {
            $scope.selectedPoints = angular.copy($scope.points);
            $scope.points.forEach(function(point) {
                point.selected = true;
            });
        } else {
            $scope.points.forEach(function(point) {
                point.selected = false;
            });
        }
    };
    
    $scope.updateSelection = function() {
        $scope.selectedPoints = $scope.points.filter(function(point) {
            return point.selected;
        });
        $scope.selectAll = $scope.selectedPoints.length === $scope.points.length;
    };
    
    // Point status functions
    $scope.getStatusClass = function(point) {
        const inspectionCount = point.userName ? point.userName.length : 0;
        if (inspectionCount >= campaign.numInspec) {
            return 'completed';
        } else if (inspectionCount > 0) {
            return 'in-progress';
        } else {
            return 'not-started';
        }
    };
    
    $scope.getStatusText = function(point) {
        const inspectionCount = point.userName ? point.userName.length : 0;
        if (inspectionCount >= campaign.numInspec) {
            return 'Completo';
        } else if (inspectionCount > 0) {
            return 'Em andamento';
        } else {
            return 'Não iniciado';
        }
    };
    
    $scope.getPointProgress = function(point) {
        const inspectionCount = point.userName ? point.userName.length : 0;
        return Math.min(100, (inspectionCount / campaign.numInspec) * 100);
    };
    
    // Point actions
    $scope.viewPoint = function(point) {
        rememberPoints();
        AdminPages.go('point-details', { campaignId: campaign._id, pointId: point._id });
    };
    
    $scope.editPoint = function(point) {
        rememberPoints();
        AdminPages.go('point-inspections', { campaignId: campaign._id, pointId: point._id });
    };
    
    // Missing applyFilters function
    $scope.applyFilters = function() {
        $scope.currentPage = 1;
        $scope.loadPoints();
    };

    $scope.close = function() {
        $uibModalInstance.dismiss('close');
    };
    
    // Get display points (for pagination)
    $scope.getDisplayPoints = function() {
        // If we have filtered points from frontend filtering, use those
        if ($scope.filteredPoints) {
            const start = ($scope.currentPage - 1) * $scope.pageSize;
            const end = start + $scope.pageSize;
            return $scope.filteredPoints.slice(start, end);
        }
        // Otherwise, return the points from backend (already paginated)
        return $scope.points;
    };
    
    // Functions for the new template
    $scope.clearFilters = function() {
        $scope.filters = {
            pointId: '',
            status: '',
            user: '',
            biome: '',
            uf: '',
            county: '',
            edited: '', // TKT-000012
            minInspections: null,
            maxInspections: null,
            hasDoubt: ''
        };
        $scope.currentPage = 1;
        $scope.loadPoints();
    };

    $scope.openDoubtResolveModal = function(point) {
        if (!point || !point.doubt) return;
        rememberPoints();
        AdminPages.go('point-doubt', { campaignId: campaign._id, pointId: point._id });
    };
    
    $scope.searchPointById = function() {
        $scope.currentPage = 1;
        $scope.loadPoints();
    };
    
    $scope.setStatusFilter = function(status) {
        $scope.filters.status = status === 'all' ? '' : status;
        $scope.applyFilters();
    };
    
    $scope.getPageNumbers = function() {
        const totalPages = $scope.getTotalPages();
        const pages = [];
        const current = $scope.currentPage;
        
        // Always show first page
        if (current > 3) {
            pages.push(1);
            if (current > 4) pages.push('...');
        }
        
        // Show current page and neighbors
        const start = Math.max(1, current - 2);
        const end = Math.min(totalPages, current + 2);
        
        for (let i = start; i <= end; i++) {
            pages.push(i);
        }
        
        // Always show last page
        if (current < totalPages - 2) {
            if (current < totalPages - 3) pages.push('...');
            pages.push(totalPages);
        }
        
        return pages;
    };
    
    $scope.previousPage = function() {
        if ($scope.currentPage > 1) {
            $scope.goToPage($scope.currentPage - 1);
        }
    };
    
    $scope.nextPage = function() {
        if ($scope.currentPage < $scope.getTotalPages()) {
            $scope.goToPage($scope.currentPage + 1);
        }
    };
    
    $scope.viewInspectorPoints = function() {
        if ($scope.selectedInspector) {
            const inspector = $scope.inspectorsList.find(i => i.name === $scope.selectedInspector);
            if (inspector) {
                $scope.inspectorStats = inspector;
            }
        }
    };
    
    $scope.downloadSelected = function() {
        if ($scope.selectedPoints.length === 0) {
            NotificationDialog.warning('Nenhum ponto selecionado');
            return;
        }
        $scope.exportSelectedPoints();
    };
    
    $scope.bulkEditSelected = function() {
        if ($scope.selectedPoints.length === 0) {
            NotificationDialog.warning('Nenhum ponto selecionado');
            return;
        }
        $scope.bulkEditInspections();
    };
    
    $scope.bulkRemoveSelected = function() {
        if ($scope.selectedPoints.length === 0) {
            NotificationDialog.warning('Nenhum ponto selecionado');
            return;
        }
        $scope.bulkRemoveInspections();
    };
    
    var pointsQuery = $location.search();
    Object.keys($scope.filters).forEach(function(key) {
        var value = pointsQuery['f_' + key];
        if (typeof value === 'string') {
            $scope.filters[key] = key === 'minInspections' || key === 'maxInspections'
                ? (/^\d+$/.test(value) ? Number(value) : null) : value;
        }
    });
    $scope.currentPage = Math.max(1, parseInt(pointsQuery.page, 10) || 1);
    if ([10, 25, 50, 100, 200].indexOf(Number(pointsQuery.pageSize)) >= 0) $scope.pageSize = String(pointsQuery.pageSize);
    $scope.searchId = typeof pointsQuery.search === 'string' ? pointsQuery.search : '';
    if (['filters', 'inspectors', 'spatial', 'remove'].indexOf(pointsQuery.tab) >= 0) $scope.activeTab = pointsQuery.tab;
    $scope.showAdvancedFilters = $scope.hasActiveFilters();

    function rememberPoints() {
        Object.keys($scope.filters).forEach(function(key) {
            var value = $scope.filters[key];
            $location.search('f_' + key, value === '' || value === null ? null : value);
        });
        $location.search('page', $scope.currentPage);
        $location.search('pageSize', $scope.pageSize);
        $location.search('search', $scope.searchId || null);
        $location.search('tab', $scope.activeTab);
    }

    $scope.loadPoints();
    // TKT-000011: carregar resumo de dúvidas para o stat-card
    $scope.loadDoubtSummary();
});

// Controller para o modal de detalhes do ponto
Application.controller('PointDetailsModalController', function ($scope, $uibModalInstance, point, campaign, NotificationDialog) {
    $scope.point = point;
    $scope.campaign = campaign;
    
    // Propriedades padrão que não devem ser mostradas nas propriedades customizadas
    $scope.defaultProperties = ['biome', 'uf', 'county', 'countyCode', 'lat', 'lon', 'longitude', 'latitude'];
    
    // Pre-calculate values to avoid digest cycles
    const inspectionCount = $scope.point.userName ? $scope.point.userName.length : 0;
    $scope.inspectionCount = inspectionCount;
    $scope.uniqueInspectors = $scope.point.userName ? new Set($scope.point.userName).size : 0;
    $scope.completionPercentage = Math.round((inspectionCount / $scope.campaign.numInspec) * 100);
    
    // Pre-calculate inspection details using actual backend structure
    if ($scope.point.inspection && $scope.point.inspection.length > 0) {
        // Use the actual backend structure with inspection array
        $scope.inspectionDetails = $scope.point.inspection.map(function(inspection, index) {
            var dateObj = new Date();
            
            // Handle date conversion safely - try fillDate first, then date
            try {
                var dateField = inspection.fillDate || inspection.date;
                if (dateField) {
                    dateObj = new Date(dateField);
                    if (isNaN(dateObj.getTime())) {
                        dateObj = new Date();
                    }
                } else {
                    dateObj = new Date();
                }
            } catch (error) {
                dateObj = new Date();
            }
            
            // Get user name from userName array at point level
            var userName = $scope.point.userName && $scope.point.userName[index];
            
            // Extract land use classes and pixel border info from form
            var landUseClasses = [];
            var pixelBorderInfo = [];
            if (inspection.form && Array.isArray(inspection.form)) {
                inspection.form.forEach(function(form) {
                    if (form.landUse) {
                        landUseClasses.push(form.landUse + ' (' + form.initialYear + '-' + form.finalYear + ')');
                        pixelBorderInfo.push({
                            landUse: form.landUse,
                            years: form.initialYear + '-' + form.finalYear,
                            value: form.pixelBorder || false
                        });
                    }
                });
            }
            
            return {
                user: userName || 'Usuário ' + (index + 1),
                date: dateObj,
                time: inspection.counter || null,
                landUseClasses: landUseClasses,
                pixelBorderInfo: pixelBorderInfo
            };
        });
    } else if ($scope.point.userName) {
        // Fallback to basic data with userName array only
        $scope.inspectionDetails = $scope.point.userName.map(function(user, index) {
            return {
                user: user,
                date: new Date(Date.now() - (index * 24 * 60 * 60 * 1000)),
                time: Math.floor(Math.random() * 300) + 60,
                landUseClasses: []
            };
        });
    } else {
        $scope.inspectionDetails = [];
    }
    
    // Keep the functions for backward compatibility but return pre-calculated values
    $scope.getInspectionCount = function() {
        return $scope.inspectionCount;
    };
    
    $scope.getUniqueInspectors = function() {
        return $scope.uniqueInspectors;
    };
    
    $scope.getCompletionPercentage = function() {
        return $scope.completionPercentage;
    };
    
    $scope.getInspectionDetails = function() {
        return $scope.inspectionDetails;
    };
    
    // Função para verificar se deve mostrar uma propriedade
    $scope.shouldShowProperty = function(key) {
        return $scope.defaultProperties.indexOf(key.toLowerCase()) === -1;
    };
    
    // Função para formatar o nome da propriedade
    $scope.formatPropertyName = function(key) {
        return key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
    };
    
    // Função para verificar se existem propriedades customizadas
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
    
    $scope.editInspection = function(inspection, index) {
        NotificationDialog.info('Funcionalidade de edição individual será implementada em breve');
    };
    
    $scope.removeInspection = function() {
        NotificationDialog.info('A remoção individual não está disponível. Utilize a remoção de inspeções na listagem de pontos.');
    };

    $scope.viewInTemporal = function() {
        var url = window.location.origin + '/#/admin/temporal?pointId=' + encodeURIComponent($scope.point._id) +
            '&campaignId=' + encodeURIComponent($scope.campaign._id);
        window.open(url, '_blank');
        $scope.close();
    };
    
    $scope.close = function() {
        $uibModalInstance.dismiss('close');
    };
});

// Controller para o modal de edição de inspeções
Application.controller('PointInspectionsEditModalController', function ($scope, $uibModalInstance, $http, point, campaign, NotificationDialog) {
    $scope.point = point;
    var destroyed = false;
    var confirmationPending = false;
    $scope.$on('$destroy', function() { destroyed = true; });

    function confirmEdit(message, action) {
        if (destroyed || confirmationPending) return;
        confirmationPending = true;
        return NotificationDialog.confirm(message, 'Confirmar alteração').then(function(confirmed) {
            if (confirmed && !destroyed) return action();
        }).finally(function() { confirmationPending = false; });
    }
    $scope.campaign = campaign;
    $scope.inspections = [];
    $scope.originalInspections = [];
    $scope.validationErrors = [];
    
    // Inicializar inspeções baseado nos dados do ponto
    $scope.initializeInspections = function() {
        $scope.inspections = [];
        
        // Se o ponto tem dados de inspeção estruturados (formato atual do backend)
        if ($scope.point.inspection && $scope.point.inspection.length > 0) {
            $scope.inspections = $scope.point.inspection.map(function(inspection, index) {
                var dateObj = new Date();
                var dateInput = '';
                
                // Handle date conversion safely - try fillDate first, then date
                try {
                    var dateField = inspection.fillDate || inspection.date;
                    if (dateField) {
                        dateObj = new Date(dateField);
                        if (!isNaN(dateObj.getTime())) {
                            dateInput = dateObj.toISOString().slice(0, 16);
                        } else {
                            dateObj = new Date();
                            dateInput = dateObj.toISOString().slice(0, 16);
                        }
                    } else {
                        dateInput = dateObj.toISOString().slice(0, 16);
                    }
                } catch (e) {
                    dateObj = new Date();
                    dateInput = dateObj.toISOString().slice(0, 16);
                }
                
                // Get user name from userName array at point level
                var userName = '';
                if ($scope.point.userName && $scope.point.userName[index]) {
                    userName = $scope.point.userName[index];
                }
                
                return {
                    user: userName,
                    date: dateObj,
                    dateInput: dateInput,
                    time: inspection.counter || null, // counter is the time spent
                    form: inspection.form && inspection.form.length > 0 ? inspection.form : [{
                        initialYear: $scope.campaign.initialYear || 2020,
                        finalYear: $scope.campaign.finalYear || 2024,
                        landUse: '',
                        pixelBorder: false
                    }],
                    editing: false,
                    isNew: false
                };
            });
        }
        // Fallback for structured inspections format
        else if ($scope.point.inspections && $scope.point.inspections.length > 0) {
            $scope.inspections = $scope.point.inspections.map(function(inspection) {
                var dateObj = new Date();
                var dateInput = '';
                
                // Handle date conversion safely
                try {
                    if (inspection.date) {
                        dateObj = new Date(inspection.date);
                        if (!isNaN(dateObj.getTime())) {
                            dateInput = dateObj.toISOString().slice(0, 16);
                        } else {
                            dateObj = new Date();
                            dateInput = dateObj.toISOString().slice(0, 16);
                        }
                    } else {
                        dateInput = dateObj.toISOString().slice(0, 16);
                    }
                } catch (e) {
                    dateObj = new Date();
                    dateInput = dateObj.toISOString().slice(0, 16);
                }
                
                return {
                    user: inspection.user || inspection.userName || '',
                    date: dateObj,
                    dateInput: dateInput,
                    time: inspection.time || null,
                    form: inspection.form && inspection.form.length > 0 ? inspection.form : [{
                        initialYear: $scope.campaign.initialYear || 2020,
                        finalYear: $scope.campaign.finalYear || 2024,
                        landUse: inspection.landUse || '',
                        pixelBorder: inspection.pixelBorder || false
                    }],
                    editing: false,
                    isNew: false
                };
            });
        }
        // Se o ponto só tem array de userName (formato antigo)
        else if ($scope.point.userName && $scope.point.userName.length > 0) {
            // Para cada usuário criar uma inspeção com dados básicos
            $scope.inspections = $scope.point.userName.map(function(user, index) {
                // Tentar extrair dados adicionais se disponíveis
                var inspectionDate = $scope.point.inspectionDates && $scope.point.inspectionDates[index] ? 
                    new Date($scope.point.inspectionDates[index]) : new Date();
                var inspectionTime = $scope.point.inspectionTimes && $scope.point.inspectionTimes[index] ? 
                    $scope.point.inspectionTimes[index] : null;
                var landUseClass = $scope.point.landUseClasses && $scope.point.landUseClasses[index] ? 
                    $scope.point.landUseClasses[index] : '';
                
                var dateInput = '';
                try {
                    if (inspectionDate && !isNaN(inspectionDate.getTime())) {
                        dateInput = inspectionDate.toISOString().slice(0, 16);
                    } else {
                        inspectionDate = new Date();
                        dateInput = inspectionDate.toISOString().slice(0, 16);
                    }
                } catch (e) {
                    inspectionDate = new Date();
                    dateInput = inspectionDate.toISOString().slice(0, 16);
                }
                
                return {
                    user: user,
                    date: inspectionDate,
                    dateInput: dateInput,
                    time: inspectionTime,
                    form: [{
                        initialYear: $scope.campaign.initialYear || 2020,
                        finalYear: $scope.campaign.finalYear || 2024,
                        landUse: landUseClass,
                        pixelBorder: false
                    }],
                    editing: false,
                    isNew: false
                };
            });
        }
        
        // Fazer backup para resetar se necessário
        $scope.originalInspections = angular.copy($scope.inspections);
    };
    
    $scope.addNewInspection = function() {
        $scope.inspections.push({
            user: '',
            date: new Date(),
            dateInput: new Date().toISOString().slice(0, 16),
            time: null,
            form: [{
                initialYear: $scope.campaign.initialYear || 2020,
                finalYear: $scope.campaign.finalYear || 2024,
                landUse: '',
                pixelBorder: false
            }],
            editing: true,
            isNew: true
        });
    };
    
    $scope.editInspection = function(inspection, index) {
        inspection.editing = true;
        
        // Handle date conversion safely
        try {
            if (inspection.date) {
                var dateObj = new Date(inspection.date);
                if (!isNaN(dateObj.getTime())) {
                    inspection.dateInput = dateObj.toISOString().slice(0, 16);
                } else {
                    inspection.dateInput = new Date().toISOString().slice(0, 16);
                }
            } else {
                inspection.dateInput = new Date().toISOString().slice(0, 16);
            }
        } catch (e) {
            inspection.dateInput = new Date().toISOString().slice(0, 16);
        }
    };
    
    $scope.saveInspection = function(inspection, index) {
        // Validar inspeção
        if (!inspection.user || inspection.user.trim() === '') {
            NotificationDialog.warning('Nome do usuário é obrigatório');
            return;
        }
        
        if (inspection.dateInput) {
            inspection.date = new Date(inspection.dateInput);
        }
        
        // Validar formulário
        var hasValidForm = false;
        for (var i = 0; i < inspection.form.length; i++) {
            var form = inspection.form[i];
            if (form.landUse && form.landUse.trim() !== '') {
                hasValidForm = true;
                break;
            }
        }
        
        if (!hasValidForm) {
            NotificationDialog.warning('Pelo menos uma classe de uso da terra deve ser especificada');
            return;
        }
        
        inspection.editing = false;
        inspection.isNew = false;
    };
    
    $scope.cancelEdit = function(inspection, index) {
        if (inspection.isNew) {
            $scope.inspections.splice(index, 1);
        } else {
            // Restaurar valores originais
            var original = $scope.originalInspections[index];
            if (original) {
                Object.assign(inspection, angular.copy(original));
            }
            inspection.editing = false;
        }
    };
    
    $scope.removeInspection = function(index) {
        var inspection = $scope.inspections[index];
        if (!inspection) return;
        return confirmEdit('Tem certeza que deseja remover esta inspeção?', function() {
            var currentIndex = $scope.inspections.indexOf(inspection);
            if (currentIndex >= 0) $scope.inspections.splice(currentIndex, 1);
        });
    };

    $scope.addFormItem = function(inspection) {
        inspection.form.push({
            initialYear: $scope.campaign.initialYear || 2020,
            finalYear: $scope.campaign.finalYear || 2024,
            landUse: '',
            pixelBorder: false
        });
    };
    
    $scope.removeFormItem = function(inspection, formIndex) {
        if (inspection.form.length > 1) {
            inspection.form.splice(formIndex, 1);
        }
    };
    
    $scope.hasChanges = function() {
        return !angular.equals($scope.inspections, $scope.originalInspections);
    };
    
    $scope.resetChanges = function() {
        return confirmEdit('Tem certeza que deseja descartar todas as alterações?', function() {
            $scope.inspections = angular.copy($scope.originalInspections);
            $scope.validationErrors = [];
        });
    };

    $scope.validateInspections = function() {
        $scope.validationErrors = [];
        
        for (var i = 0; i < $scope.inspections.length; i++) {
            var inspection = $scope.inspections[i];
            
            if (!inspection.user || inspection.user.trim() === '') {
                $scope.validationErrors.push(`Inspeção #${i + 1}: Nome do usuário é obrigatório`);
            }
            
            if (!inspection.date) {
                $scope.validationErrors.push(`Inspeção #${i + 1}: Data é obrigatória`);
            }
            
            var hasValidForm = false;
            for (var j = 0; j < inspection.form.length; j++) {
                var form = inspection.form[j];
                if (form.landUse && form.landUse.trim() !== '') {
                    hasValidForm = true;
                    break;
                }
            }
            
            if (!hasValidForm) {
                $scope.validationErrors.push(`Inspeção #${i + 1}: Pelo menos uma classe de uso da terra deve ser especificada`);
            }
        }
        
        return $scope.validationErrors.length === 0;
    };
    
    // 2026-08-18 — A edição de inspeções nunca chegou a ser persistida: o
    // `$http.put` estava comentado e o modal exibia sucesso simulado, dando ao
    // administrador a impressão de que as alterações haviam sido gravadas. Não
    // existe endpoint de edição de inspeções no servidor, e criá-lo exige
    // definir antes como a alteração se relaciona com a consolidação de
    // classes e com a auditoria de `points_audit`.
    //
    // Até lá, o modal informa a limitação em vez de mentir. A remoção de
    // inspeções — essa sim implementada e auditada — está disponível na tabela
    // de pontos do gerenciador de campanhas.
    $scope.saveAllChanges = function() {
        if (!$scope.validateInspections()) {
            return;
        }
        
        NotificationDialog.warning(
            'A edição de inspeções ainda não é gravada no servidor. Para retirar inspeções de um ponto, '
            + 'utilize a ação "Remover Inspeções" na tabela de pontos do gerenciador de campanhas.',
            'Funcionalidade Indisponível'
        );
    };
    
    $scope.close = function() {
        $uibModalInstance.dismiss('cancel');
    };
    
    // Inicializar
    $scope.initializeInspections();
});

// Controller do modal de formulário
Application.controller('CampaignFormModalController', function ($scope, $uibModalInstance, $http, campaign, isNew, NotificationDialog, sampleMarkerService) {
    $scope.campaign = campaign;
    var destroyed = false;
    var landUsePending = false;
    $scope.$on('$destroy', function() { destroyed = true; });
    $scope.isNew = isNew;
    $scope.visParamOptions = [];
    $scope.landsatVisParams = [];
    $scope.sentinelVisParams = [];
    $scope.loading = true;
    $scope.currentYear = new Date().getFullYear();
    var bdcCollections = { landsat: 'landsat-2', 'sentinel-2': 'S2_L2A-1' };
    $scope.bdc = { source: ['stac', 'bdc'].includes(campaign.imagerySource) ? campaign.imagerySource : 'legacy', loading: false, error: null, collections: [] };

    function isCbersCollection(id) {
        return typeof id === 'string' && id.length <= 180 &&
            /^(?:CB\d[A-Z]?|CBERS\d?|mosaic-cbers\d[a-z]?)-[A-Za-z0-9_-]+$(?![\s\S])/.test(id);
    }

    function collectionStrategies(collection) {
        if (!collection) return [];
        var cbers = isCbersCollection(collection.id);
        var supported = cbers ? (collection.id.indexOf('mosaic-cbers') === 0 ? ['catalog_cloud'] : ['local_cloud', 'catalog_cloud'])
            : ['local_cloud', 'local_unusable'];
        if (collection.selectionStrategies === undefined) return cbers ? [] : supported;
        if (!Array.isArray(collection.selectionStrategies)) return [];
        return supported.filter(function (strategy) { return collection.selectionStrategies.indexOf(strategy) !== -1; });
    }

    $scope.bdcCollectionOptions = function () {
        return $scope.bdc.collections.filter(function (entry) {
            return entry && (campaign.imageType === 'cbers' ? isCbersCollection(entry.id) : entry.id === bdcCollections[campaign.imageType]) &&
                Array.isArray(entry.profiles) && entry.profiles.length && collectionStrategies(entry).length;
        });
    };

    $scope.bdcStrategies = function () {
        var config = campaign.bdcConfig;
        return collectionStrategies(config && $scope.bdcCollectionOptions().find(function (entry) { return entry.id === config.collection; }));
    };

    $scope.bdcProfiles = function () {
        var config = campaign.bdcConfig;
        var collection = config && $scope.bdc.collections.find(function (entry) { return entry.id === config.collection; });
        return collection && Array.isArray(collection.profiles) ? collection.profiles : [];
    };

    if (campaign.imagerySource === 'stac' && !campaign.stacVisualization) campaign.stacVisualization = 'original';
    var initializeBdcProfile = false;
    function prepareBdcConfig() {
        if (!campaign.bdcConfig) {
            initializeBdcProfile = true;
            campaign.bdcConfig = { schemaVersion: 1, collection: bdcCollections[campaign.imageType],
                selectionStrategy: 'local_cloud', bufferRadiusM: 1000, periodPolicy: 'tvi-seasonal-v1',
                profiles: [], defaultProfile: null };
        }
    }

    function selectInitialBdcProfile() {
        var config = campaign.bdcConfig;
        var profiles = $scope.bdcProfiles();
        if (initializeBdcProfile && config && !config.selectionRevision && Array.isArray(config.profiles) && !config.profiles.length && profiles.length) {
            config.profiles = [profiles[0].id];
            config.defaultProfile = profiles[0].id;
            initializeBdcProfile = false;
        }
    }

    $scope.loadBdcCatalog = function () {
        if (destroyed || $scope.bdc.loading) return;
        $scope.bdc.loading = true;
        $scope.bdc.error = null;
        $http.get('/api/bdc/catalog').then(function (response) {
            if (destroyed) return;
            $scope.bdc.collections = response.data && Array.isArray(response.data.collections) ? response.data.collections : [];
            $scope.bdc.loading = false;
            selectInitialBdcProfile();
        }).catch(function () {
            if (destroyed) return;
            $scope.bdc.loading = false;
            $scope.bdc.collections = [];
            $scope.bdc.error = 'Não foi possível carregar o catálogo BDC. Tente novamente antes de salvar.';
        });
    };

    const stacOptions = {
        landsat: ['landsat-tvi-true', 'landsat-tvi-agri', 'landsat-tvi-false', 'landsat-tvi-ndvi'],
        sentinel: ['tvi-green', 'tvi-red', 'tvi-rgb', 'tvi-ndvi']
    };
    const stacProfiles = {};
    Object.keys(stacOptions).forEach(function (sensor) {
        stacProfiles[sensor] = stacOptions[sensor].map(value => ({ value, label: value }));
    });
    $scope.campaignProfiles = function (sensor) {
        return $scope.bdc.source === 'stac' ? stacProfiles[sensor] : $scope[sensor + 'VisParams'];
    };

    $scope.onImagerySourceChange = function () {
        campaign.imagerySource = $scope.bdc.source === 'legacy' ? null : $scope.bdc.source;
        if (campaign.imagerySource === 'stac') {
            campaign.useDynamicMaps = true;
            campaign.stacVisualization = campaign.stacVisualization || 'original';
            if (campaign.wmsConfig) campaign.wmsConfig.enabled = false;
            if (!['landsat', 'sentinel-2'].includes(campaign.imageType)) {
                campaign.imageType = 'landsat';
            }
            $scope.onImageTypeChange();
        }
        $scope.bdc.sourceNotice = null;
        if ($scope.bdc.source !== 'bdc') {
            if (campaign.imageType === 'cbers') {
                campaign.imageType = 'landsat';
                $scope.bdc.sourceNotice = 'BDC.CBERS_LEGACY_NOTICE';
                $scope.onImageTypeChange();
            }
            return;
        }
        campaign.useDynamicMaps = true;
        prepareBdcConfig();
        $scope.loadBdcCatalog();
    };

    $scope.onBdcCollectionChange = function () {
        initializeBdcProfile = false;
        var config = campaign.bdcConfig;
        config.profiles = [];
        config.defaultProfile = null;
        var strategies = $scope.bdcStrategies();
        if (strategies.indexOf(config.selectionStrategy) === -1) config.selectionStrategy = strategies[0] || null;
    };

    $scope.toggleBdcProfile = function (profile) {
        var config = campaign.bdcConfig;
        var index = config.profiles.indexOf(profile.id);
        if (index === -1) config.profiles.push(profile.id);
        else config.profiles.splice(index, 1);
        if (config.profiles.indexOf(config.defaultProfile) === -1) config.defaultProfile = config.profiles[0] || null;
    };

    $scope.bdcValidationError = function () {
        var config = campaign.bdcConfig;
        if ($scope.bdc.loading || $scope.bdc.error) return $scope.bdc.error || 'Aguarde o catálogo BDC.';
        if (!bdcCollections[campaign.imageType] && campaign.imageType !== 'cbers') return 'Selecione Landsat, Sentinel-2 ou CBERS para usar o BDC.';
        if (!campaign.useDynamicMaps || (campaign.wmsConfig && campaign.wmsConfig.enabled)) return 'O BDC requer mapas dinâmicos e WMS desabilitado.';
        if (!config || !$scope.bdcCollectionOptions().some(function (entry) { return entry.id === config.collection; })) return 'Selecione uma coleção compatível com o sensor.';
        if ($scope.bdcStrategies().indexOf(config.selectionStrategy) === -1) return 'Selecione um critério disponível para a coleção.';
        if (!Number.isFinite(config.bufferRadiusM) || config.bufferRadiusM < 100 || config.bufferRadiusM > 5000) return 'O raio de qualidade deve estar entre 100 e 5.000 metros.';
        var available = $scope.bdcProfiles().map(function (profile) { return profile.id; });
        if (!Array.isArray(config.profiles) || !config.profiles.length || config.profiles.some(function (id) { return available.indexOf(id) === -1; })) return 'Selecione composições disponíveis no catálogo BDC.';
        if (config.profiles.indexOf(config.defaultProfile) === -1) return 'Selecione uma composição padrão entre as composições habilitadas.';
        return null;
    };
    
    // Inicializar arrays se não existirem
    if (!$scope.campaign.visParams) {
        $scope.campaign.visParams = [];
    }
    if (!$scope.campaign.defaultVisParam) {
        $scope.campaign.defaultVisParam = null;
    }

    // Inicializar defaultLandUse (TKT-000005). Valor vazio mantém o comportamento atual
    // (primeira caixa do formulário de transição nasce sem pré-seleção).
    if (typeof $scope.campaign.defaultLandUse !== 'string') {
        $scope.campaign.defaultLandUse = '';
    }

    // Inicializar imageType se não existir
    if (!$scope.campaign.imageType) {
        $scope.campaign.imageType = 'landsat'; // Padrão para Landsat
    }
    if ($scope.bdc.source === 'bdc') {
        prepareBdcConfig();
        $scope.loadBdcCatalog();
    }

    // TKT-000006: garantir o default do flag de carregamento automático dos
    // gráficos de série temporal. Quando ausente (campanhas antigas),
    // assumir true para preservar o comportamento anterior.
    if ($scope.campaign.autoLoadTimeseries === undefined || $scope.campaign.autoLoadTimeseries === null) {
        $scope.campaign.autoLoadTimeseries = true;
    }
    
    // Inicializar configuração WMS se não existir
    if (!$scope.campaign.wmsConfig) {
        $scope.campaign.wmsConfig = {
            enabled: false,
            baseUrl: '',
            layers: []
        };
    }
    if (!$scope.campaign.wmsPeriod) {
        $scope.campaign.wmsPeriod = 'BOTH';
    }
    if (!Number.isInteger($scope.campaign.zoomLevel)) {
        $scope.campaign.zoomLevel = 13;
    }
    $scope.campaign.sampleMarker = sampleMarkerService.core.normalize($scope.campaign.sampleMarker);
    $scope.sampleMarkerSizePx = function () {
        return sampleMarkerService.core.screenSizePx($scope.campaign.sampleMarker.radiusMeters, $scope.campaign.zoomLevel);
    };

    // Colunas de point.properties exibidas no quadro de localização do
    // intérprete e do supervisor, por idioma da interface.
    $scope.campaign.propertyDisplay = PointPropertyDisplayCore.normalize($scope.campaign.propertyDisplay);
    $scope.propertyDisplayLists = [
        { id: 'default', label: 'Padrão' },
        { id: 'pt-BR', label: 'Português' },
        { id: 'en', label: 'Inglês' },
        { id: 'id', label: 'Indonésio' }
    ];
    $scope.propertyDisplayLimits = PointPropertyDisplayCore.LIMITS;
    $scope.propertyDisplaySelection = {};
    $scope.formatPropertyKey = PointPropertyDisplayCore.formatKey;
    $scope.propertyKeys = Array.isArray($scope.campaign.properties)
        ? $scope.campaign.properties.filter(function (key) { return typeof key === 'string' && key; })
        : [];

    // Cada importação de GeoJSON substitui campaign.properties pelas chaves do
    // último arquivo; vazia, a lista vem das chaves gravadas nos pontos.
    if (!$scope.propertyKeys.length && !isNew && $scope.campaign._id) {
        $http.get('/api/campaigns/' + encodeURIComponent($scope.campaign._id) + '/properties')
            .then(function (response) {
                $scope.propertyKeys = PointPropertyDisplayCore.keysFromAnalysis(response.data);
            })
            .catch(function () {
                $scope.propertyKeys = [];
            });
    }

    function propertyDisplayList(listId) {
        return $scope.campaign.propertyDisplay[listId];
    }

    $scope.availablePropertyKeys = function (listId) {
        var used = propertyDisplayList(listId).map(function (item) { return item.key; });
        return $scope.propertyKeys.filter(function (key) { return used.indexOf(key) === -1; });
    };

    $scope.addPropertyDisplayItem = function (listId) {
        var key = $scope.propertyDisplaySelection[listId];
        var list = propertyDisplayList(listId);
        var exists = list.some(function (item) { return item.key === key; });
        if (!key || exists || list.length >= PointPropertyDisplayCore.LIMITS.items) {
            return;
        }
        list.push({ key: key, label: '' });
        $scope.propertyDisplaySelection[listId] = '';
    };

    $scope.movePropertyDisplayItem = function (listId, index, delta) {
        var list = propertyDisplayList(listId);
        var target = index + delta;
        if (target < 0 || target >= list.length) {
            return;
        }
        var item = list[index];
        list[index] = list[target];
        list[target] = item;
    };

    $scope.removePropertyDisplayItem = function (listId, index) {
        propertyDisplayList(listId).splice(index, 1);
    };

    // Buscar capabilities da API
    $http.get('/service/capabilities')
        .then(function(response) {
            const capabilities = response.data;
            
            // Processar visparams do Landsat
            const landsatCol = capabilities.find(col => col.satellite === 'landsat');
            if (landsatCol && landsatCol.visparam_details) {
                $scope.landsatVisParams = landsatCol.visparam_details.map(vp => ({
                    value: vp.name,
                    label: vp.display_name,
                    description: vp.description,
                    satellite: 'landsat'
                }));
            }
            
            // Processar visparams do Sentinel
            const sentinelCol = capabilities.find(col => col.satellite === 'sentinel');
            if (sentinelCol && sentinelCol.visparam_details) {
                $scope.sentinelVisParams = sentinelCol.visparam_details.map(vp => ({
                    value: vp.name,
                    label: vp.display_name,
                    description: vp.description,
                    satellite: 'sentinel'
                }));
            }
            
            // Combinar todas as opções
            $scope.visParamOptions = [
                ...$scope.landsatVisParams,
                ...$scope.sentinelVisParams
            ];
            
            $scope.loading = false;
        })
        .catch(function(error) {
            console.error('Erro ao buscar capabilities:', error);
            NotificationDialog.error('Erro ao carregar opções de visualização');
            $scope.loading = false;
        });
    
    $scope.save = function() {
        if (!$scope.campaign._id && $scope.isNew) {
            NotificationDialog.error('ID da campanha é obrigatório');
            return;
        }
        
        if ($scope.bdc.source === 'stac' && (campaign.initialYear < (campaign.imageType === 'landsat' ? 1985 : 2017) ||
            campaign.finalYear > new Date().getFullYear() || campaign.initialYear > campaign.finalYear)) {
            NotificationDialog.error('Confira o período da campanha. O STAC oferece Landsat desde 1985 e Sentinel-2 desde 2017.');
            return;
        }
        if ($scope.bdc.source !== 'bdc' && campaign.imageType === 'cbers') {
            NotificationDialog.error('CBERS está disponível apenas na fonte BDC.');
            return;
        }
        if ($scope.bdc.source === 'bdc') {
            var bdcError = $scope.bdcValidationError();
            if (bdcError) {
                NotificationDialog.error(bdcError);
                return;
            }
        }
        // Validar parâmetros de visualização para Landsat e Sentinel
        if ($scope.bdc.source !== 'bdc' && ($scope.campaign.imageType === 'landsat' || $scope.campaign.imageType === 'sentinel-2') &&
            (!$scope.campaign.visParams || $scope.campaign.visParams.length === 0)) {
            NotificationDialog.error('Selecione pelo menos um parâmetro de visualização');
            return;
        }
        
        // Validar configuração WMS
        if ($scope.campaign.imageType === 'wms' && $scope.campaign.wmsConfig.enabled) {
            if (!$scope.campaign.wmsConfig.baseUrl || $scope.campaign.wmsConfig.baseUrl.trim() === '') {
                NotificationDialog.error('URL Base do Servidor WMS é obrigatória quando WMS está habilitado');
                return;
            }
        }
        
        // Se há visparams selecionados mas nenhum padrão, definir o primeiro como padrão
        if ($scope.campaign.visParams && $scope.campaign.visParams.length > 0 && !$scope.campaign.defaultVisParam) {
            $scope.campaign.defaultVisParam = $scope.campaign.visParams[0];
        }
        
        $uibModalInstance.close($scope.campaign);
    };
    
    $scope.cancel = function() {
        $uibModalInstance.dismiss('cancel');
    };
    
    $scope.addLandUse = function() {
        if (destroyed || landUsePending) return;
        landUsePending = true;
        return NotificationDialog.prompt('Digite o tipo de uso da terra:', 'Adicionar classe').then(function(value) {
            landUsePending = false;
            if (destroyed || typeof value !== 'string') return;
            var landUse = value.trim();
            if (landUse && !$scope.campaign.landUse.includes(landUse)) $scope.campaign.landUse.push(landUse);
        });
    };

    $scope.removeLandUse = function(index) {
        var removed = $scope.campaign.landUse[index];
        $scope.campaign.landUse.splice(index, 1);
        // Se a classe removida era a classe inicial padrão, limpar a pré-seleção
        // para evitar estado inconsistente (TKT-000005).
        if ($scope.campaign.defaultLandUse && $scope.campaign.defaultLandUse === removed) {
            $scope.campaign.defaultLandUse = '';
        }
    };

    // Importação das classes de outra campanha: a lista da origem substitui a
    // atual exatamente como está, evitando redigitar dezenas de classes.
    function closedLandUseImport() {
        return { open: false, query: '', results: [], selected: null, loading: false };
    }

    function countLabel(count, singular, plural) {
        return count === 1 ? singular : plural.replace('{n}', count);
    }

    $scope.landUseImport = closedLandUseImport();

    $scope.toggleLandUseImport = function () {
        var open = !$scope.landUseImport.open;
        $scope.landUseImport = closedLandUseImport();
        $scope.landUseImport.open = open;
    };

    $scope.searchLandUseSources = function () {
        var query = ($scope.landUseImport.query || '').trim();
        $scope.landUseImport.selected = null;
        if (query.length < 2) {
            $scope.landUseImport.results = [];
            $scope.landUseImport.loading = false;
            return;
        }
        $scope.landUseImport.loading = true;
        $http.get('/api/campaigns/search', { params: { q: query, limit: 20, withLandUse: true } })
            .then(function (response) {
                // Respostas fora de ordem: só a da busca vigente é aplicada.
                if (query !== ($scope.landUseImport.query || '').trim()) {
                    return;
                }
                $scope.landUseImport.results = LandUseImportCore.sources(response.data && response.data.results, $scope.campaign._id);
                $scope.landUseImport.loading = false;
            })
            .catch(function () {
                if (query !== ($scope.landUseImport.query || '').trim()) {
                    return;
                }
                $scope.landUseImport.results = [];
                $scope.landUseImport.loading = false;
            });
    };

    $scope.selectLandUseSource = function (source) {
        $scope.landUseImport.selected = source;
    };

    $scope.confirmLandUseImport = function () {
        if (destroyed || landUsePending) return;
        var source = angular.copy($scope.landUseImport.selected);
        if (!source) {
            return;
        }
        var apply = function () {
            var imported = LandUseImportCore.importLandUse(source.landUse, $scope.campaign.defaultLandUse);
            $scope.campaign.landUse = imported.landUse;
            $scope.campaign.defaultLandUse = imported.defaultLandUse;
            $scope.landUseImport = closedLandUseImport();
        };
        var current = Array.isArray($scope.campaign.landUse) ? $scope.campaign.landUse : [];
        if (!current.length) {
            apply();
            return;
        }
        var message = countLabel(current.length, 'A classe atual será substituída', 'As {n} classes atuais serão substituídas') +
            countLabel(source.count, ' pela classe de ', ' pelas {n} classes de ') + source.id + '.';
        if (!isNew) {
            message += ' Inspeções já registradas mantêm os nomes antigos das classes.';
        }
        landUsePending = true;
        return NotificationDialog.confirm(message, 'Importar classes').then(function (confirmed) {
            landUsePending = false;
            if (confirmed && !destroyed) {
                apply();
            }
        });
    };
    
    // Funções para gerenciar visparams
    $scope.isVisParamSelected = function(visparam) {
        return $scope.campaign.visParams && $scope.campaign.visParams.includes(visparam.value);
    };
    
    $scope.toggleVisParam = function(visparam) {
        if (!$scope.campaign.visParams) {
            $scope.campaign.visParams = [];
        }
        
        const index = $scope.campaign.visParams.indexOf(visparam.value);
        if (index > -1) {
            // Remover se já está selecionado
            $scope.campaign.visParams.splice(index, 1);
            
            // Se era o padrão, limpar
            if ($scope.campaign.defaultVisParam === visparam.value) {
                $scope.campaign.defaultVisParam = null;
            }
        } else {
            // Adicionar se não está selecionado
            $scope.campaign.visParams.push(visparam.value);
            
            // Se não há padrão, definir este como padrão
            if (!$scope.campaign.defaultVisParam) {
                $scope.campaign.defaultVisParam = visparam.value;
            }
        }
    };
    
    $scope.setDefaultVisParam = function(visparam) {
        // Toggle do default - se já é default, remove; senão define como default
        if ($scope.campaign.defaultVisParam === visparam.value) {
            $scope.campaign.defaultVisParam = null;
        } else if ($scope.isVisParamSelected(visparam)) {
            $scope.campaign.defaultVisParam = visparam.value;
        }
    };
    
    $scope.isDefaultVisParam = function(visparam) {
        return $scope.campaign.defaultVisParam === visparam.value;
    };
    
    // Função para obter o nome amigável do visparam padrão
    $scope.getDefaultVisParamDisplayName = function() {
        if (!$scope.campaign.defaultVisParam) return '';
        
        // Procurar nos visparams do Landsat
        var found = $scope.campaignProfiles('landsat').find(function(vp) {
            return vp.value === $scope.campaign.defaultVisParam;
        });
        
        // Se não encontrou, procurar nos do Sentinel
        if (!found) {
            found = $scope.campaignProfiles('sentinel').find(function(vp) {
                return vp.value === $scope.campaign.defaultVisParam;
            });
        }
        
        return found ? found.label : $scope.campaign.defaultVisParam;
    };
    
    // Função chamada quando o imageType muda
    $scope.onImageTypeChange = function() {
        if ($scope.bdc.source === 'bdc') {
            prepareBdcConfig();
            if (campaign.bdcConfig.collection !== bdcCollections[campaign.imageType]) {
                campaign.bdcConfig.collection = bdcCollections[campaign.imageType];
                $scope.onBdcCollectionChange();
            }
            return;
        }
        // Limpar seleções anteriores quando trocar de tipo
        if ($scope.campaign.visParams && $scope.campaign.visParams.length > 0) {
            // Verificar se os visparams selecionados são do tipo atual
            var validVisParams = [];
            
            if ($scope.campaign.imageType === 'landsat') {
                // Manter apenas visparams do Landsat
                validVisParams = $scope.campaign.visParams.filter(function(vp) {
                    return $scope.campaignProfiles('landsat').some(function(lvp) {
                        return lvp.value === vp;
                    });
                });
            } else if ($scope.campaign.imageType === 'sentinel-2' || 
                      $scope.campaign.imageType === 'sentinel-2-l2a' ||
                      ($scope.campaign.imageType && $scope.campaign.imageType.toLowerCase().includes('sentinel'))) {
                // Manter apenas visparams do Sentinel
                validVisParams = $scope.campaign.visParams.filter(function(vp) {
                    return $scope.campaignProfiles('sentinel').some(function(svp) {
                        return svp.value === vp;
                    });
                });
            }
            
            // Atualizar visparams
            $scope.campaign.visParams = validVisParams;
            
            // Verificar se o default ainda é válido
            if ($scope.campaign.defaultVisParam && !validVisParams.includes($scope.campaign.defaultVisParam)) {
                $scope.campaign.defaultVisParam = validVisParams.length > 0 ? validVisParams[0] : null;
            }
        }
        
        // Se mudou para planet ou WMS, limpar tudo
        if ($scope.campaign.imageType === 'planet' || $scope.campaign.imageType === 'wms') {
            $scope.campaign.visParams = [];
            $scope.campaign.defaultVisParam = null;
        }
        
        // Se mudou para WMS, garantir que wmsConfig existe
        if ($scope.campaign.imageType === 'wms' && !$scope.campaign.wmsConfig) {
            $scope.campaign.wmsConfig = {
                enabled: false,
                baseUrl: '',
                layers: []
            };
        }
    };
    
    // Funções para gerenciar camadas WMS
    $scope.addWmsLayer = function() {
        // Encontrar o próximo ano disponível
        var usedYears = ($scope.campaign.wmsConfig.layers || []).map(function(layer) {
            return layer.year;
        });
        
        var initialYear = $scope.campaign.initialYear || 1985;
        var finalYear = $scope.campaign.finalYear || 2024;
        var nextYear = initialYear;
        
        // Encontrar o primeiro ano não usado
        for (var year = initialYear; year <= finalYear; year++) {
            if (!usedYears.includes(year)) {
                nextYear = year;
                break;
            }
        }
        
        // Se todos os anos estão sendo usados, usar o último ano + 1 (será validado no backend)
        if (nextYear === initialYear && usedYears.length > 0) {
            nextYear = Math.max.apply(Math, usedYears) + 1;
        }
        
        if (!$scope.campaign.wmsConfig.layers) {
            $scope.campaign.wmsConfig.layers = [];
        }
        
        $scope.campaign.wmsConfig.layers.push({
            year: nextYear,
            dryUrl: '',
            wetUrl: ''
        });
    };
    
    $scope.removeWmsLayer = function(index) {
        $scope.campaign.wmsConfig.layers.splice(index, 1);
    };
});

Application.controller('ImportClassificationsModalController', function ($scope, $uibModalInstance, $http, $timeout, campaign) {
    $scope.campaign = campaign;
    $scope.isProcessing = false;
    $scope.isCompleted = false;
    $scope.success = false;
    $scope.isWarning = false;
    $scope.progress = 0;
    $scope.processed = 0;
    $scope.updated = 0;
    $scope.skipped = 0;
    $scope.noClassCount = 0;
    $scope.elapsedTime = 0;
    $scope.errorMessage = '';
    $scope.warningMessage = '';

    // Result finals
    $scope.totalPoints = 0;
    $scope.updatedFinal = 0;
    $scope.skippedFinal = 0;
    $scope.noClassFinal = 0;
    $scope.durationFinal = 0;

    // Modo de importação: 'properties' ou 'file'
    $scope.importMode = 'file';
    $scope.selectedFile = null;
    $scope.fileInfo = null;
    $scope.fileError = '';
    $scope.maxDistance = 50;
    $scope.notMatchedCount = 0;
    $scope.matchedCount = 0;
    $scope.notMatchedFinal = 0;
    $scope.matchedFinal = 0;

    // Pré-validação para modo propriedades
    $scope.preValidation = null;
    $scope.isValidating = false;

    var socket = null;
    var elapsedTimer = null;
    var fileContent = null;

    // Carregar pré-validação ao abrir o modal
    function loadPreValidation() {
        $scope.isValidating = true;
        $http.get('/api/campaigns/' + campaign._id + '/pre-validate-classifications').then(
            function(response) {
                $timeout(function() {
                    $scope.preValidation = response.data;
                    $scope.isValidating = false;
                });
            },
            function() {
                $timeout(function() {
                    $scope.preValidation = { hasClassProperties: false, allProperties: [] };
                    $scope.isValidating = false;
                });
            }
        );
    }

    loadPreValidation();

    $scope.setFile = function(element) {
        var file = element.files[0];
        if (!file) {
            $scope.$apply(function() {
                $scope.selectedFile = null;
                $scope.fileInfo = null;
                $scope.fileError = '';
                fileContent = null;
            });
            return;
        }

        $scope.$apply(function() {
            $scope.selectedFile = file;
            $scope.fileInfo = null;
            $scope.fileError = '';
        });

        var reader = new FileReader();
        reader.onload = function(e) {
            $scope.$apply(function() {
                try {
                    fileContent = e.target.result;
                    var geojson = JSON.parse(fileContent);

                    if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
                        $scope.fileError = 'Arquivo inválido: deve ser um FeatureCollection com features.';
                        $scope.fileInfo = null;
                        fileContent = null;
                        return;
                    }

                    // Detectar propriedades CLASS_YYYY
                    var classProps = {};
                    var sampleSize = Math.min(geojson.features.length, 50);
                    for (var i = 0; i < sampleSize; i++) {
                        var props = geojson.features[i].properties;
                        if (props) {
                            Object.keys(props).forEach(function(key) {
                                if (/^class_\d{4}$/i.test(key)) {
                                    classProps[key.toUpperCase()] = true;
                                }
                            });
                        }
                    }

                    var classPropsArr = Object.keys(classProps).sort();

                    $scope.fileInfo = {
                        name: file.name,
                        size: (file.size / (1024 * 1024)).toFixed(2) + ' MB',
                        featuresCount: geojson.features.length,
                        classProperties: classPropsArr
                    };

                    if (classPropsArr.length === 0) {
                        $scope.fileError = 'Nenhuma propriedade CLASS_YYYY encontrada nas features.';
                    }
                } catch (parseErr) {
                    $scope.fileError = 'Erro ao ler o arquivo: JSON inválido.';
                    $scope.fileInfo = null;
                    fileContent = null;
                }
            });
        };
        reader.onerror = function() {
            $scope.$apply(function() {
                $scope.fileError = 'Erro ao ler o arquivo.';
                $scope.fileInfo = null;
                fileContent = null;
            });
        };
        reader.readAsText(file);
    };

    $scope.startImport = function() {
        if ($scope.importMode === 'file') {
            startImportFromFile();
        } else {
            startImportFromProperties();
        }
    };

    function startImportFromProperties() {
        $scope.isProcessing = true;
        $scope.elapsedTime = 0;

        elapsedTimer = setInterval(function() {
            $scope.elapsedTime++;
            $scope.$apply();
        }, 1000);

        socket = window.getAdminSocket();
        socket.emit('join', 'import-classifications');

        socket.on('import-classifications-started', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.totalPoints = data.totalPoints;
            });
        });

        socket.on('import-classifications-progress', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.processed = data.processed;
                $scope.updated = data.updated;
                $scope.skipped = data.skipped;
                $scope.noClassCount = data.noClassCount;
                $scope.progress = data.progress;
            });
        });

        socket.on('import-classifications-completed', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.isProcessing = false;
                $scope.isCompleted = true;
                $scope.totalPoints = data.totalPoints;
                $scope.updatedFinal = data.updatedCount;
                $scope.skippedFinal = data.skippedCount;
                $scope.noClassFinal = data.noClassCount;
                $scope.durationFinal = data.duration;
                $scope.progress = 100;

                if (data.updatedCount > 0) {
                    $scope.success = true;
                    $scope.isWarning = false;
                } else if (data.noClassCount > 0 && data.updatedCount === 0) {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Nenhum ponto possui propriedades CLASS_YYYY. Use o modo "De arquivo GeoJSON" para importar classificações a partir de um arquivo externo.';
                } else if (data.skippedCount > 0 && data.updatedCount === 0) {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Todos os pontos já possuem classificações importadas anteriormente.';
                } else {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Nenhuma classificação foi importada. Verifique se os dados estão no formato esperado.';
                }
                cleanupTimer();
            });
        });

        socket.on('import-classifications-failed', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.isProcessing = false;
                $scope.isCompleted = true;
                $scope.success = false;
                $scope.errorMessage = data.error || 'Erro desconhecido';
                cleanupTimer();
            });
        });

        $http.post('/api/campaigns/' + campaign._id + '/import-classifications').then(
            function(response) {
                // Resposta recebida, aguardando eventos do socket
            },
            function(error) {
                $timeout(function() {
                    $scope.isProcessing = false;
                    $scope.isCompleted = true;
                    $scope.success = false;
                    $scope.errorMessage = (error.data && error.data.error) || 'Erro ao iniciar importação';
                    cleanupTimer();
                });
            }
        );
    }

    function startImportFromFile() {
        if (!fileContent || !$scope.fileInfo) return;

        $scope.isProcessing = true;
        $scope.elapsedTime = 0;

        elapsedTimer = setInterval(function() {
            $scope.elapsedTime++;
            $scope.$apply();
        }, 1000);

        socket = window.getAdminSocket();
        socket.emit('join', 'import-classifications-file');

        socket.on('import-file-started', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.totalPoints = data.totalPoints;
            });
        });

        socket.on('import-file-progress', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.processed = data.processed;
                $scope.updated = data.updated;
                $scope.skipped = data.skipped;
                $scope.matchedCount = data.matched;
                $scope.notMatchedCount = data.notMatched;
                $scope.noClassCount = data.noClassCount;
                $scope.progress = data.progress;
            });
        });

        socket.on('import-file-completed', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.isProcessing = false;
                $scope.isCompleted = true;
                $scope.totalPoints = data.totalPoints;
                $scope.updatedFinal = data.updatedCount;
                $scope.skippedFinal = data.skippedCount;
                $scope.noClassFinal = data.noClassCount;
                $scope.matchedFinal = data.matchedCount;
                $scope.notMatchedFinal = data.notMatchedCount;
                $scope.durationFinal = data.duration;
                $scope.progress = 100;

                if (data.updatedCount > 0) {
                    $scope.success = true;
                    $scope.isWarning = false;
                } else if (data.notMatchedCount > 0 && data.matchedCount === 0) {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Nenhuma feature do arquivo correspondeu espacialmente aos pontos da campanha. Verifique se as coordenadas são compatíveis ou aumente a tolerância.';
                } else if (data.noClassCount > 0 && data.updatedCount === 0) {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'As features corresponderam, mas nenhuma possui propriedades CLASS_YYYY. Verifique o formato do arquivo.';
                } else if (data.skippedCount > 0 && data.updatedCount === 0) {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Todos os pontos correspondidos já possuem classificações importadas anteriormente.';
                } else {
                    $scope.success = false;
                    $scope.isWarning = true;
                    $scope.warningMessage = 'Nenhuma classificação foi importada. Verifique o arquivo e as coordenadas.';
                }
                cleanupTimer();
            });
        });

        socket.on('import-file-failed', function(data) {
            if (data.campaignId !== campaign._id) return;
            $timeout(function() {
                $scope.isProcessing = false;
                $scope.isCompleted = true;
                $scope.success = false;
                $scope.errorMessage = data.error || 'Erro desconhecido';
                cleanupTimer();
            });
        });

        $http.post('/api/campaigns/' + campaign._id + '/import-classifications-file', {
            geojsonContent: fileContent,
            filename: $scope.selectedFile ? $scope.selectedFile.name : 'arquivo.geojson',
            maxDistance: $scope.maxDistance || 50
        }, { timeout: 600000 }).then(
            function(response) {
                // Resposta recebida, aguardando eventos do socket
            },
            function(error) {
                $timeout(function() {
                    $scope.isProcessing = false;
                    $scope.isCompleted = true;
                    $scope.success = false;
                    $scope.errorMessage = (error.data && error.data.error) || 'Erro ao iniciar importação do arquivo';
                    cleanupTimer();
                });
            }
        );
    }

    function cleanupTimer() {
        if (elapsedTimer) {
            clearInterval(elapsedTimer);
            elapsedTimer = null;
        }
    }

    function cleanupSocket() {
        if (socket) {
            socket.off('import-classifications-started');
            socket.off('import-classifications-progress');
            socket.off('import-classifications-completed');
            socket.off('import-classifications-failed');
            socket.off('import-file-started');
            socket.off('import-file-progress');
            socket.off('import-file-completed');
            socket.off('import-file-failed');
            socket.emit('leave', 'import-classifications');
            socket.emit('leave', 'import-classifications-file');
        }
    }

    $scope.cancel = function() {
        $uibModalInstance.dismiss('cancel');
    };

    $scope.close = function() {
        $uibModalInstance.close({ success: true });
    };

    $scope.$on('$destroy', function() {
        cleanupTimer();
        cleanupSocket();
    });
});

// ---------------------------------------------------------------------
// TKT-000011: controller do modal administrativo de resolução de dúvidas.
// Permite ao super-admin ler o histórico de comentários, adicionar uma
// resposta e transicionar o status (ABERTA ↔ RESOLVIDA) com motivo
// obrigatório. As chamadas usam os endpoints registrados em
// routes/doubts.js.
// ---------------------------------------------------------------------
Application.controller('AdminDoubtResolveModalController', function ($scope, $uibModalInstance, $http, point, campaign, mode, i18nService) {
    $scope.point = point;
    $scope.campaign = campaign;
    $scope.doubt = angular.copy(point.doubt || {});
    $scope.newComment = { text: '' };
    $scope.transition = { reason: '' };
    $scope.submitting = false;
    $scope.errorMessage = null;
    $scope._modified = false;

    // O modal é compartilhado por três perfis com permissões de escrita
    // distintas no servidor:
    //  - 'admin' (super-admin): comenta e transiciona via rotas /api/* —
    //    fluxo original do painel administrativo.
    //  - 'supervisor': as rotas /api/* respondem 401 para a sessão TVI; a
    //    escrita permitida é a marcação via
    //    PUT /service/points/:id/doubt/supervisor-mark (mesmo fluxo da tela
    //    /supervisor).
    //  - 'reader' (inspetor): somente leitura de comentários e histórico.
    $scope.isAdminMode = mode !== 'supervisor' && mode !== 'reader';
    $scope.isSupervisorMode = mode === 'supervisor';

    // Mesma derivação usada em controllers/supervisor.js: o rótulo é
    // calculado do estado real da dúvida, sem campo de status paralelo.
    var deriveDoubtMark = function (doubt) {
        if (!doubt) return null;
        if (doubt.example === true) return 'EXEMPLO';
        if (doubt.status === 'RESOLVIDA') return 'RESOLVIDO';
        return 'NAO_VISTO';
    };
    $scope.doubtMark = deriveDoubtMark($scope.doubt);

    var STATUS_LABEL_KEYS = {
        ABERTA: 'DOUBT.STATUSES.ABERTA',
        RESOLVIDA: 'DOUBT.STATUSES.RESOLVIDA'
    };
    var ROLE_LABEL_KEYS = {
        'super-admin': 'DOUBT.ROLES.ADMIN',
        supervisor: 'DOUBT.ROLES.SUPERVISOR',
        inspector: 'DOUBT.ROLES.INSPECTOR'
    };

    $scope.statusLabel = function (status) {
        return STATUS_LABEL_KEYS[status] ? i18nService.translate(STATUS_LABEL_KEYS[status]) : status;
    };

    $scope.roleLabel = function (role) {
        return ROLE_LABEL_KEYS[role] ? i18nService.translate(ROLE_LABEL_KEYS[role]) : role;
    };

    $scope.setDoubtMark = function (mark) {
        if (!$scope.isSupervisorMode || $scope.submitting) return;
        if (mark === $scope.doubtMark) return;

        $scope.errorMessage = null;
        $scope.submitting = true;
        var url = '/service/points/' + encodeURIComponent(point._id) + '/doubt/supervisor-mark';
        $http.put(url, { mark: mark })
            .then(function (response) {
                $scope.submitting = false;
                $scope._modified = true;
                var data = response && response.data;
                if (data && data.doubt) {
                    $scope.doubt = data.doubt;
                }
                $scope.doubtMark = (data && data.mark) || deriveDoubtMark($scope.doubt);
            }, function (error) {
                $scope.submitting = false;
                $scope.errorMessage = (error && error.data && error.data.error) ? error.data.error : i18nService.translate('SUPERVISOR.DOUBT.MARK_FAILED');
            });
    };

    $scope.cancel = function () {
        // Se houve modificação, fechamos com payload para forçar refresh na
        // lista pai; caso contrário, dismiss não dispara reload.
        if ($scope._modified) {
            $uibModalInstance.close({ modified: true, doubt: $scope.doubt });
        } else {
            $uibModalInstance.dismiss('cancel');
        }
    };

    // Recarrega a dúvida diretamente do servidor para manter o modal
    // sincronizado após escrita (evita stale data em sessões longas).
    function refreshDoubt() {
        return $http.get('/service/points/' + encodeURIComponent(point._id) + '/doubt')
            .then(function (response) {
                if (response && response.data && response.data.doubt) {
                    $scope.doubt = response.data.doubt;
                }
            }, function () { /* silencioso: mantém estado local */ });
    }

    $scope.addComment = function () {
        $scope.errorMessage = null;
        var text = ($scope.newComment.text || '').trim();
        if (text.length < 5) {
            $scope.errorMessage = 'A resposta deve ter ao menos 5 caracteres.';
            return;
        }
        if (text.length > 2000) {
            $scope.errorMessage = 'A resposta excede 2000 caracteres.';
            return;
        }

        $scope.submitting = true;
        var campaignId = campaign && campaign._id ? campaign._id : point.campaign;
        var url = '/api/campaigns/' + encodeURIComponent(campaignId) + '/points/' + encodeURIComponent(point._id) + '/doubt/comments';
        $http.post(url, { text: text })
            .then(function (response) {
                $scope.submitting = false;
                $scope._modified = true;
                $scope.newComment.text = '';
                if (response && response.data && response.data.doubt) {
                    $scope.doubt = response.data.doubt;
                } else {
                    refreshDoubt();
                }
            }, function (error) {
                $scope.submitting = false;
                $scope.errorMessage = (error && error.data && error.data.error) ? error.data.error : 'Não foi possível adicionar o comentário.';
            });
    };

    $scope.resolve = function (targetStatus) {
        $scope.errorMessage = null;
        var reason = ($scope.transition.reason || '').trim();
        if (!reason) {
            $scope.errorMessage = 'Informe o motivo da transição.';
            return;
        }
        if (reason.length > 500) {
            $scope.errorMessage = 'Motivo excede 500 caracteres.';
            return;
        }

        $scope.submitting = true;
        var url = '/api/points/' + encodeURIComponent(point._id) + '/doubt/resolve';
        $http.put(url, { status: targetStatus, reason: reason })
            .then(function (response) {
                $scope.submitting = false;
                $scope._modified = true;
                $scope.transition.reason = '';
                if (response && response.data && response.data.doubt) {
                    $scope.doubt = response.data.doubt;
                } else {
                    refreshDoubt();
                }
            }, function (error) {
                $scope.submitting = false;
                $scope.errorMessage = (error && error.data && error.data.error) ? error.data.error : 'Não foi possível alterar o status.';
            });
    };
});
