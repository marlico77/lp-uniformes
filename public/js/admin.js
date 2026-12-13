(() => {
    const STORAGE_KEY = 'uniform_lp_admin_token';

    const ALL_SIZES = {
        infantil: ['N2', 'N4', 'N6', 'N8', 'N10', 'N12', 'N14', 'N16'],
        adulto: ['P', 'M', 'G', 'GG', 'G1', 'G2', 'G3', 'G4']
    };

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));

    const formatBRL = value => (Number(value) || 0).toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL'
    });

    const formatDateBR = iso => {
        if (!iso) return '-';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '-';
        return d.toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const whatsappHref = phone => {
        const digits = String(phone || '').replace(/\D/g, '');
        if (digits.length < 10) return '';
        const full = digits.startsWith('55') ? digits : `55${digits}`;
        return `https://wa.me/${full}`;
    };

    // Estado
    let token = sessionStorage.getItem(STORAGE_KEY) || '';
    let currentUser = null;
    let pendingDeleteId = null;
    let searchDebounce = null;
    let toastTimer = null;

    // DOM Login
    const loginView = document.getElementById('login-view');
    const dashboardView = document.getElementById('dashboard-view');
    const loginForm = document.getElementById('admin-login-form');
    const loginUsername = document.getElementById('login-username');
    const loginPassword = document.getElementById('login-password');
    const togglePassBtn = document.getElementById('toggle-password-btn');
    const loginError = document.getElementById('login-error');
    const loginBtn = document.getElementById('btn-login-submit');
    const loginBtnText = document.getElementById('login-btn-text');

    // DOM Dashboard
    const adminUserLabel = document.getElementById('admin-user-label');
    const btnRefresh = document.getElementById('btn-refresh');
    const btnLogout = document.getElementById('btn-logout');

    const kpiOrders = document.getElementById('kpi-orders');
    const kpiOrdersSub = document.getElementById('kpi-orders-sub');
    const kpiPieces = document.getElementById('kpi-pieces');
    const kpiPiecesSub = document.getElementById('kpi-pieces-sub');
    const kpiAmount = document.getElementById('kpi-amount');
    const kpiProfile = document.getElementById('kpi-profile');

    const summaryInfantilGrid = document.getElementById('summary-infantil-grid');
    const summaryAdultoGrid = document.getElementById('summary-adulto-grid');

    const filterSearch = document.getElementById('filter-search');
    const filterCategory = document.getElementById('filter-category');
    const filterSize = document.getElementById('filter-size');
    const filterAge = document.getElementById('filter-age');
    const filterDateFrom = document.getElementById('filter-date-from');
    const filterDateTo = document.getElementById('filter-date-to');
    const filterSort = document.getElementById('filter-sort');
    const btnClearFilters = document.getElementById('btn-clear-filters');

    const btnExportExcel = document.getElementById('btn-export-excel');
    const btnExportPdfComplete = document.getElementById('btn-export-pdf-complete');
    const btnExportPdfFactory = document.getElementById('btn-export-pdf-factory');
    const exportScopeNote = document.getElementById('export-scope-note');

    const ordersCountCaption = document.getElementById('orders-count-caption');
    const ordersFeedback = document.getElementById('orders-feedback');
    const ordersTableBody = document.getElementById('orders-table-body');
    const ordersCardsList = document.getElementById('orders-cards-list');

    // Modal Excluir
    const deleteModal = document.getElementById('delete-modal');
    const deleteModalMessage = document.getElementById('delete-modal-message');
    const btnCancelDelete = document.getElementById('btn-cancel-delete');
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    const toastEl = document.getElementById('admin-toast');

    const showToast = (msg) => {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 2800);
    };

    const setAuth = (newToken, user) => {
        token = newToken || '';
        currentUser = user || null;
        if (token) {
            sessionStorage.setItem(STORAGE_KEY, token);
        } else {
            sessionStorage.removeItem(STORAGE_KEY);
        }
    };

    const showLogin = () => {
        if (dashboardView) dashboardView.style.display = 'none';
        if (loginView) loginView.style.display = 'flex';
    };

    const showDashboard = () => {
        if (loginView) loginView.style.display = 'none';
        if (dashboardView) dashboardView.style.display = 'flex';
        if (adminUserLabel && currentUser) {
            const roleLabel = currentUser.role === 'admin' ? 'Administrador' : 'Secretaria';
            adminUserLabel.textContent = `${currentUser.username} • ${roleLabel}`;
        }
    };

    const populateSizeFilterOptions = (selectedCategory, keepValue) => {
        if (!filterSize) return;
        const current = keepValue ?? filterSize.value;
        const list = selectedCategory === 'infantil'
            ? ALL_SIZES.infantil.map(s => ({ label: `Infantil — ${s}`, value: s }))
            : selectedCategory === 'adulto'
                ? ALL_SIZES.adulto.map(s => ({ label: `Adulto — ${s}`, value: s }))
                : [
                    ...ALL_SIZES.infantil.map(s => ({ label: `Infantil — ${s}`, value: s })),
                    ...ALL_SIZES.adulto.map(s => ({ label: `Adulto — ${s}`, value: s }))
                ];

        filterSize.innerHTML = '<option value="">Todos os tamanhos</option>' + list
            .map(opt => `<option value="${escapeHTML(opt.value)}">${escapeHTML(opt.label)}</option>`)
            .join('');

        if (list.some(opt => opt.value === current)) {
            filterSize.value = current;
        } else {
            filterSize.value = '';
        }
    };

    const buildFilterParams = (extra = {}) => {
        const params = new URLSearchParams();
        if (filterSearch?.value.trim()) params.set('search', filterSearch.value.trim());
        if (filterCategory?.value) params.set('category', filterCategory.value);
        if (filterSize?.value) params.set('size', filterSize.value);
        if (filterAge?.value) params.set('ageGroup', filterAge.value);
        if (filterDateFrom?.value) params.set('dateFrom', filterDateFrom.value);
        if (filterDateTo?.value) params.set('dateTo', filterDateTo.value);
        if (filterSort?.value) params.set('sort', filterSort.value);
        for (const [k, v] of Object.entries(extra)) {
            if (v) params.set(k, v);
        }
        return params;
    };

    const hasActiveFilters = () => Boolean(
        filterSearch?.value.trim()
        || filterCategory?.value
        || filterSize?.value
        || filterAge?.value
        || filterDateFrom?.value
        || filterDateTo?.value
    );

    const apiRequest = async (url, options = {}) => {
        const res = await fetch(url, {
            ...options,
            headers: {
                'Authorization': `Bearer ${token}`,
                ...(options.headers || {})
            }
        });
        if (res.status === 401) {
            setAuth('', null);
            showLogin();
            throw new Error('Sessão expirada. Entre novamente.');
        }
        return res;
    };

    const loadOrders = async () => {
        if (!token) return;
        if (ordersFeedback) ordersFeedback.style.display = 'none';

        try {
            const params = buildFilterParams();
            const res = await apiRequest(`/api/admin/orders?${params.toString()}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao carregar pedidos.');
            renderDashboard(data);
        } catch (err) {
            console.error('[ADMIN] Erro ao carregar pedidos:', err);
            if (ordersFeedback) {
                ordersFeedback.textContent = err.message || 'Erro ao carregar pedidos.';
                ordersFeedback.style.display = 'block';
            }
        }
    };

    const renderSizeChips = (container, categoryKey, sizesList) => {
        if (!container) return;
        const activeCat = filterCategory?.value || '';
        const activeSize = filterSize?.value || '';

        container.innerHTML = sizesList.map(entry => {
            const isActive = activeSize === entry.size && (!activeCat || activeCat === categoryKey);
            const isZero = entry.quantity === 0;
            return `
                <button type="button"
                    class="size-stat-chip${isActive ? ' active' : ''}${isZero ? ' zero' : ''}"
                    data-quick-cat="${escapeHTML(categoryKey)}"
                    data-quick-size="${escapeHTML(entry.size)}"
                    title="Filtrar por ${escapeHTML(entry.categoryLabel)} ${escapeHTML(entry.size)}">
                    <span class="size-stat-name">${escapeHTML(entry.size)}</span>
                    <span class="size-stat-qty">${entry.quantity}x</span>
                </button>
            `;
        }).join('');
    };

    const renderDashboard = (data) => {
        const { orders = [], summary, overall } = data;
        const filteredMode = hasActiveFilters();

        if (kpiOrders) kpiOrders.textContent = String(summary.totalOrders);
        if (kpiOrdersSub) {
            kpiOrdersSub.textContent = filteredMode
                ? `de ${overall.totalOrders} resposta(s) no total`
                : 'Total registrado no banco';
        }
        if (kpiPieces) kpiPieces.textContent = String(summary.totalPieces);
        if (kpiPiecesSub) {
            kpiPiecesSub.textContent = `Infantil: ${summary.infantilPieces} • Adulto: ${summary.adultoPieces}`;
        }
        if (kpiAmount) kpiAmount.textContent = formatBRL(summary.totalAmount);
        if (kpiProfile) kpiProfile.textContent = `${summary.minorRespondents} / ${summary.adultRespondents}`;

        if (exportScopeNote) {
            exportScopeNote.textContent = filteredMode
                ? `Exportação filtrada: ${summary.totalOrders} pedido(s) e ${summary.totalPieces} camisa(s).`
                : `Exportação completa: ${summary.totalOrders} pedido(s) e ${summary.totalPieces} camisa(s).`;
        }

        const allSizes = overall.allSizes || [];
        renderSizeChips(summaryInfantilGrid, 'infantil', allSizes.filter(s => s.category === 'infantil'));
        renderSizeChips(summaryAdultoGrid, 'adulto', allSizes.filter(s => s.category === 'adulto'));

        if (ordersCountCaption) {
            ordersCountCaption.textContent = filteredMode
                ? `Exibindo ${orders.length} de ${overall.totalOrders} pedido(s) com os filtros ativos.`
                : `${orders.length} pedido(s) recebido(s) no total.`;
        }

        const isAdmin = currentUser?.role === 'admin';

        // Tabela Desktop
        if (ordersTableBody) {
            if (orders.length === 0) {
                ordersTableBody.innerHTML = '<tr><td colspan="8" class="empty-cell">Nenhum pedido encontrado para os filtros selecionados.</td></tr>';
            } else {
                ordersTableBody.innerHTML = orders.map(order => {
                    const wa = whatsappHref(order.phone);
                    const phoneHtml = wa
                        ? `<a href="${escapeHTML(wa)}" target="_blank" rel="noopener noreferrer" class="wa-link">${escapeHTML(order.phone)}</a>`
                        : escapeHTML(order.phone);
                    const respHtml = order.isAdult
                        ? '<span class="adult-pill">Maior de idade</span>'
                        : `<div class="resp-line">Resp.: ${escapeHTML(order.responsibleName)}</div>`;
                    const shirtsHtml = (order.items || []).map(i => `
                        <span class="shirt-pill">
                            <strong>${i.quantity}x</strong> ${i.category === 'infantil' ? 'Inf.' : 'Ad.'} ${escapeHTML(i.size)}
                        </span>
                    `).join('');

                    return `
                        <tr>
                            <td><span class="protocol-pill">#${escapeHTML(order.protocol)}</span></td>
                            <td>
                                <strong>${escapeHTML(order.pathfinderName)}</strong>
                                ${respHtml}
                            </td>
                            <td>${phoneHtml}</td>
                            <td><div class="shirt-badges-wrap">${shirtsHtml}</div></td>
                            <td><strong>${order.totalQuantity}</strong></td>
                            <td class="amount-cell">${escapeHTML(formatBRL(order.totalAmount))}</td>
                            <td class="date-cell">${escapeHTML(formatDateBR(order.createdAt))}</td>
                            <td class="col-actions">
                                ${isAdmin ? `<button type="button" class="btn-delete-row" data-delete-id="${order.id}" data-delete-label="#${escapeHTML(order.protocol)} (${escapeHTML(order.pathfinderName)})">Excluir</button>` : '—'}
                            </td>
                        </tr>
                    `;
                }).join('');
            }
        }

        // Cards Mobile
        if (ordersCardsList) {
            if (orders.length === 0) {
                ordersCardsList.innerHTML = '<div class="empty-cell">Nenhum pedido encontrado para os filtros selecionados.</div>';
            } else {
                ordersCardsList.innerHTML = orders.map(order => {
                    const wa = whatsappHref(order.phone);
                    const phoneHtml = wa
                        ? `<a href="${escapeHTML(wa)}" target="_blank" rel="noopener noreferrer" class="wa-link">${escapeHTML(order.phone)}</a>`
                        : escapeHTML(order.phone);
                    const respHtml = order.isAdult
                        ? '<span class="adult-pill">Maior de idade</span>'
                        : `<div class="resp-line">Resp.: ${escapeHTML(order.responsibleName)}</div>`;
                    const shirtsHtml = (order.items || []).map(i => `
                        <span class="shirt-pill">
                            <strong>${i.quantity}x</strong> ${i.category === 'infantil' ? 'Infantil' : 'Adulto'} ${escapeHTML(i.size)}
                        </span>
                    `).join('');

                    return `
                        <article class="order-mobile-card">
                            <div class="mobile-card-top">
                                <span class="protocol-pill">#${escapeHTML(order.protocol)}</span>
                                <span class="date-cell">${escapeHTML(formatDateBR(order.createdAt))}</span>
                            </div>
                            <div class="mobile-card-person">
                                <strong>${escapeHTML(order.pathfinderName)}</strong>
                                ${respHtml}
                            </div>
                            <div>WhatsApp: ${phoneHtml}</div>
                            <div class="shirt-badges-wrap">${shirtsHtml}</div>
                            <div class="mobile-card-bottom">
                                <div class="mobile-card-total">
                                    <span>${order.totalQuantity} ${order.totalQuantity === 1 ? 'camisa' : 'camisas'} • </span>
                                    <strong>${escapeHTML(formatBRL(order.totalAmount))}</strong>
                                </div>
                                ${isAdmin ? `<button type="button" class="btn-delete-row" data-delete-id="${order.id}" data-delete-label="#${escapeHTML(order.protocol)} (${escapeHTML(order.pathfinderName)})">Excluir</button>` : ''}
                            </div>
                        </article>
                    `;
                }).join('');
            }
        }
    };

    const downloadExport = async (endpoint, fallbackFilename, triggerBtn, extra = {}) => {
        const originalText = triggerBtn?.textContent || '';
        if (triggerBtn) {
            triggerBtn.disabled = true;
            triggerBtn.textContent = 'Gerando...';
        }
        try {
            const params = buildFilterParams(extra);
            const res = await apiRequest(`${endpoint}?${params.toString()}`);
            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                throw new Error(errJson.error || 'Falha ao gerar arquivo.');
            }
            const blob = await res.blob();
            const disp = res.headers.get('Content-Disposition') || '';
            const match = /filename="([^"]+)"/.exec(disp);
            const filename = match ? match[1] : fallbackFilename;

            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            showToast(`Download iniciado: ${filename}`);
        } catch (err) {
            showToast(err.message || 'Erro ao exportar arquivo.');
        } finally {
            if (triggerBtn) {
                triggerBtn.disabled = false;
                triggerBtn.textContent = originalText;
            }
        }
    };

    // --- Eventos de Login ---
    if (togglePassBtn && loginPassword) {
        togglePassBtn.addEventListener('click', () => {
            const isHidden = loginPassword.type === 'password';
            loginPassword.type = isHidden ? 'text' : 'password';
            togglePassBtn.textContent = isHidden ? 'Ocultar' : 'Mostrar';
        });
    }

    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (loginError) loginError.style.display = 'none';
            loginBtn.disabled = true;
            loginBtnText.textContent = 'Entrando...';

            try {
                const res = await fetch('/api/admin/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        username: loginUsername.value.trim(),
                        password: loginPassword.value
                    })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.token) {
                    throw new Error(data.error || 'Usuário ou senha inválidos.');
                }
                setAuth(data.token, data.user);
                loginForm.reset();
                showDashboard();
                await loadOrders();
            } catch (err) {
                if (loginError) {
                    loginError.textContent = err.message || 'Erro ao autenticar.';
                    loginError.style.display = 'block';
                }
            } finally {
                loginBtn.disabled = false;
                loginBtnText.textContent = 'Entrar no Painel';
            }
        });
    }

    // --- Eventos do Dashboard ---
    if (btnLogout) {
        btnLogout.addEventListener('click', () => {
            setAuth('', null);
            showLogin();
        });
    }

    if (btnRefresh) {
        btnRefresh.addEventListener('click', async () => {
            await loadOrders();
            showToast('Pedidos atualizados!');
        });
    }

    if (filterSearch) {
        filterSearch.addEventListener('input', () => {
            clearTimeout(searchDebounce);
            searchDebounce = setTimeout(loadOrders, 250);
        });
    }

    if (filterCategory) {
        filterCategory.addEventListener('change', () => {
            populateSizeFilterOptions(filterCategory.value);
            loadOrders();
        });
    }

    [filterSize, filterAge, filterDateFrom, filterDateTo, filterSort].forEach(el => {
        if (el) el.addEventListener('change', loadOrders);
    });

    if (btnClearFilters) {
        btnClearFilters.addEventListener('click', () => {
            if (filterSearch) filterSearch.value = '';
            if (filterCategory) filterCategory.value = '';
            populateSizeFilterOptions('');
            if (filterAge) filterAge.value = '';
            if (filterDateFrom) filterDateFrom.value = '';
            if (filterDateTo) filterDateTo.value = '';
            if (filterSort) filterSort.value = 'newest';
            loadOrders();
        });
    }

    // Clique rápido nos chips do resumo por tamanho
    [summaryInfantilGrid, summaryAdultoGrid].forEach(grid => {
        if (!grid) return;
        grid.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-quick-size]');
            if (!chip) return;
            const cat = chip.dataset.quickCat;
            const sz = chip.dataset.quickSize;
            const alreadyActive = filterCategory.value === cat && filterSize.value === sz;

            if (alreadyActive) {
                filterCategory.value = '';
                populateSizeFilterOptions('');
            } else {
                filterCategory.value = cat;
                populateSizeFilterOptions(cat, sz);
                filterSize.value = sz;
            }
            loadOrders();
        });
    });

    // Exportações Excel e PDF
    if (btnExportExcel) {
        btnExportExcel.addEventListener('click', () => {
            downloadExport('/api/admin/export/excel', 'pedidos-uniformes.xlsx', btnExportExcel);
        });
    }

    if (btnExportPdfComplete) {
        btnExportPdfComplete.addEventListener('click', () => {
            downloadExport('/api/admin/export/pdf', 'pedidos-uniformes-completo.pdf', btnExportPdfComplete, { mode: 'complete' });
        });
    }

    if (btnExportPdfFactory) {
        btnExportPdfFactory.addEventListener('click', () => {
            downloadExport('/api/admin/export/pdf', 'pedidos-uniformes-fabrica.pdf', btnExportPdfFactory, { mode: 'factory' });
        });
    }

    // Exclusão de pedido (delegação para desktop e mobile)
    const openDeleteModal = (id, label) => {
        pendingDeleteId = id;
        if (deleteModalMessage) {
            deleteModalMessage.textContent = `Tem certeza que deseja excluir o pedido ${label}? Esta ação não pode ser desfeita.`;
        }
        if (deleteModal) deleteModal.style.display = 'flex';
    };

    const closeDeleteModal = () => {
        pendingDeleteId = null;
        if (deleteModal) deleteModal.style.display = 'none';
    };

    [ordersTableBody, ordersCardsList].forEach(container => {
        if (!container) return;
        container.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-delete-id]');
            if (!btn) return;
            openDeleteModal(btn.dataset.deleteId, btn.dataset.deleteLabel);
        });
    });

    if (btnCancelDelete) btnCancelDelete.addEventListener('click', closeDeleteModal);
    if (deleteModal) {
        deleteModal.addEventListener('click', (e) => {
            if (e.target === deleteModal) closeDeleteModal();
        });
    }

    if (btnConfirmDelete) {
        btnConfirmDelete.addEventListener('click', async () => {
            if (!pendingDeleteId) return;
            btnConfirmDelete.disabled = true;
            try {
                const res = await apiRequest(`/api/admin/orders/${pendingDeleteId}`, { method: 'DELETE' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Erro ao excluir pedido.');
                closeDeleteModal();
                showToast('Pedido excluído com sucesso.');
                await loadOrders();
            } catch (err) {
                showToast(err.message || 'Erro ao excluir pedido.');
            } finally {
                btnConfirmDelete.disabled = false;
            }
        });
    }

    // Inicialização
    populateSizeFilterOptions('');
    (async () => {
        if (!token) {
            showLogin();
            return;
        }
        try {
            const res = await apiRequest('/api/admin/me');
            if (!res.ok) throw new Error('Sessão inválida');
            const data = await res.json();
            currentUser = data.user;
            showDashboard();
            await loadOrders();
        } catch {
            setAuth('', null);
            showLogin();
        }
    })();
})();
