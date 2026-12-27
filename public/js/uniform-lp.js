(() => {
    const UNIT_PRICE = 65;

    const UNIFORM_CATALOG = {
        infantil: {
            key: 'infantil',
            label: 'Camiseta Infantil',
            shortLabel: 'Infantil',
            heading: 'Camisetas Infantis',
            subtitle: 'Tamanhos N2 ao N16 — medidas em centímetros',
            sizes: [
                { size: 'N2', widthCm: 30, lengthCm: 36 },
                { size: 'N4', widthCm: 32, lengthCm: 40 },
                { size: 'N6', widthCm: 34, lengthCm: 44 },
                { size: 'N8', widthCm: 36, lengthCm: 46 },
                { size: 'N10', widthCm: 38, lengthCm: 50 },
                { size: 'N12', widthCm: 40, lengthCm: 54 },
                { size: 'N14', widthCm: 42, lengthCm: 56 },
                { size: 'N16', widthCm: 46, lengthCm: 60 }
            ]
        },
        adulto: {
            key: 'adulto',
            label: 'Camiseta Adulto',
            shortLabel: 'Adulto',
            heading: 'Camisetas (Adulto)',
            subtitle: 'Tamanhos P ao G4 — medidas em centímetros',
            sizes: [
                { size: 'P', widthCm: 52, lengthCm: 66 },
                { size: 'M', widthCm: 55, lengthCm: 68 },
                { size: 'G', widthCm: 58, lengthCm: 70 },
                { size: 'GG', widthCm: 61, lengthCm: 72 },
                { size: 'G1', widthCm: 63, lengthCm: 74 },
                { size: 'G2', widthCm: 65, lengthCm: 76 },
                { size: 'G3', widthCm: 68, lengthCm: 78 },
                { size: 'G4', widthCm: 72, lengthCm: 80 }
            ]
        }
    };

    const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));

    const formatBRL = value => {
        const num = Number(value) || 0;
        return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    };

    const findSizeSpec = (categoryKey, sizeCode) => {
        const category = UNIFORM_CATALOG[categoryKey];
        if (!category) return null;
        return category.sizes.find(entry => entry.size === sizeCode) || null;
    };

    // Estado: Infantil vem primeiro em tudo
    let activeMeasureTab = 'infantil';
    let pickerState = { category: 'infantil', size: '', quantity: 1 };
    let cart = []; // [{ category, size, quantity }]
    let toastTimer = null;

    // Referências DOM
    const measureTabs = document.querySelectorAll('.measure-tab-btn');
    const measureHeading = document.getElementById('measure-table-heading');
    const measureSubtitle = document.getElementById('measure-table-subtitle');
    const measureDiagramCategory = document.getElementById('measure-diagram-category');
    const measureTableBody = document.getElementById('measure-table-body');

    const pickerCatButtons = document.querySelectorAll('[data-picker-category]');
    const pickerSizeGrid = document.getElementById('picker-size-grid');
    const pickerQtyDec = document.getElementById('picker-qty-dec');
    const pickerQtyInc = document.getElementById('picker-qty-inc');
    const pickerQtyInput = document.getElementById('picker-qty-input');
    const pickerSelectionInfo = document.getElementById('picker-selection-info');
    const pickerAddPrice = document.getElementById('picker-add-price');
    const addToCartBtn = document.getElementById('btn-add-to-cart');

    const cartList = document.getElementById('order-cart-list');
    const summaryTotalPill = document.getElementById('order-total-pill');
    const cartTotalPrice = document.getElementById('cart-total-price');
    const cartUnitBreakdown = document.getElementById('cart-unit-breakdown');

    const orderForm = document.getElementById('uniform-order-form');
    const isAdultCheckbox = document.getElementById('order-is-adult');
    const responsibleGroup = document.getElementById('responsible-name-group');
    const responsibleInput = document.getElementById('order-responsible-name');
    const phoneInput = document.getElementById('order-phone');
    const submitBtn = document.getElementById('btn-submit-order');
    const submitText = document.getElementById('order-submit-text');
    const submitSpinner = document.getElementById('order-submit-spinner');
    const feedbackBox = document.getElementById('order-feedback');

    const successCard = document.getElementById('order-success-card');
    const successProtocol = document.getElementById('success-protocol-badge');
    const successMeta = document.getElementById('success-recap-meta');
    const successItemsList = document.getElementById('success-recap-items');

    const closedModal = document.getElementById('orders-closed-modal');
    const closeClosedModalBtn = document.getElementById('btn-close-closed-modal');
    const closedBanner = document.getElementById('orders-closed-banner');

    // Por padrão o site permanece liberado; caso o servidor informe closesAt, agenda bloqueio exato
    let closesAtMs = null;
    let serverOffsetMs = 0;
    let ordersClosed = false;
    let closeCutoffTimer = null;

    const nowServerMs = () => Date.now() + serverOffsetMs;
    const hasReachedCloseCutoff = () => closesAtMs !== null && nowServerMs() >= closesAtMs;

    const showClosedPopup = () => {
        if (!closedModal) return;
        closedModal.style.display = 'flex';
        closeClosedModalBtn?.focus();
    };

    const hideClosedPopup = () => {
        if (!closedModal) return;
        closedModal.style.display = 'none';
    };

    const lockOrdersUI = ({ openPopup = true } = {}) => {
        ordersClosed = true;
        if (closeCutoffTimer) {
            clearTimeout(closeCutoffTimer);
            closeCutoffTimer = null;
        }
        if (orderForm) {
            orderForm.style.display = 'none';
            orderForm.querySelectorAll('input, button, select, textarea').forEach(el => {
                el.disabled = true;
            });
        }
        if (successCard) {
            successCard.style.display = 'none';
        }
        if (closedBanner) {
            closedBanner.style.display = 'flex';
        }
        if (openPopup) {
            showClosedPopup();
        }
    };

    const unlockOrdersUI = () => {
        ordersClosed = false;
        if (closedBanner) {
            closedBanner.style.display = 'none';
        }
        hideClosedPopup();
        if (orderForm && (!successCard || successCard.style.display === 'none')) {
            orderForm.style.display = 'flex';
            orderForm.querySelectorAll('input, button, select, textarea').forEach(el => {
                el.disabled = false;
            });
            syncAdultToggle();
        }
    };

    const scheduleExactCloseCutoff = () => {
        if (closeCutoffTimer) {
            clearTimeout(closeCutoffTimer);
            closeCutoffTimer = null;
        }
        if (closesAtMs === null) return;
        const remainingMs = closesAtMs - nowServerMs();
        if (remainingMs <= 0) {
            lockOrdersUI({ openPopup: true });
            return;
        }
        // setTimeout suporta até ~24,8 dias (2^31 - 1 ms); fazemos clamp seguro
        const delay = Math.min(remainingMs, 2147483647);
        closeCutoffTimer = setTimeout(() => {
            if (hasReachedCloseCutoff()) {
                lockOrdersUI({ openPopup: true });
            } else {
                scheduleExactCloseCutoff();
            }
        }, delay);
    };

    if (closeClosedModalBtn) {
        closeClosedModalBtn.addEventListener('click', hideClosedPopup);
    }
    if (closedModal) {
        closedModal.addEventListener('click', (e) => {
            if (e.target === closedModal) hideClosedPopup();
        });
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && closedModal && closedModal.style.display !== 'none') {
            hideClosedPopup();
        }
    });
    const successTotalPrice = document.getElementById('success-total-price');
    const newOrderBtn = document.getElementById('btn-new-order');

    const toastEl = document.getElementById('lp-toast');
    const backToTopBtn = document.getElementById('back-to-top');

    // --- Toast rápido ---
    const showToast = (message) => {
        if (!toastEl) return;
        toastEl.textContent = message;
        toastEl.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toastEl.classList.remove('visible');
        }, 2600);
    };

    // --- Feedback de erro/sucesso no formulário ---
    const showFeedback = (message, type) => {
        if (!feedbackBox) return;
        feedbackBox.textContent = message;
        feedbackBox.className = `contact-feedback ${type}`;
        feedbackBox.style.display = 'block';
    };

    const clearFeedback = () => {
        if (!feedbackBox) return;
        feedbackBox.style.display = 'none';
        feedbackBox.className = 'contact-feedback';
        feedbackBox.textContent = '';
    };

    // --- Operações do Carrinho ---
    const addToCart = (category, size, quantity) => {
        const spec = findSizeSpec(category, size);
        if (!spec) return false;
        const safeQty = Math.min(100, Math.max(1, parseInt(quantity, 10) || 1));

        const existing = cart.find(item => item.category === category && item.size === size);
        if (existing) {
            existing.quantity = Math.min(100, existing.quantity + safeQty);
        } else {
            cart.push({ category, size, quantity: safeQty });
        }

        clearFeedback();
        renderCart();
        return true;
    };

    // --- Renderização da Tabela de Medidas ---
    const renderMeasureTable = () => {
        const category = UNIFORM_CATALOG[activeMeasureTab] || UNIFORM_CATALOG.infantil;
        if (measureHeading) measureHeading.textContent = category.heading;
        if (measureSubtitle) measureSubtitle.textContent = category.subtitle;
        if (measureDiagramCategory) measureDiagramCategory.textContent = category.label;

        measureTabs.forEach(btn => {
            const isActive = btn.dataset.category === activeMeasureTab;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });

        if (!measureTableBody) return;
        measureTableBody.innerHTML = category.sizes.map(entry => `
            <tr>
                <td><span class="size-badge-cell">${escapeHTML(entry.size)}</span></td>
                <td><strong>${entry.widthCm} cm</strong></td>
                <td><strong>${entry.lengthCm} cm</strong></td>
            </tr>
        `).join('');
    };

    // --- Renderização do Seletor de Camisa ---
    const renderPicker = () => {
        const cat = UNIFORM_CATALOG[pickerState.category] || UNIFORM_CATALOG.infantil;

        pickerCatButtons.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.pickerCategory === pickerState.category);
        });

        if (pickerQtyInput) {
            pickerQtyInput.value = String(pickerState.quantity);
        }

        if (pickerSizeGrid) {
            pickerSizeGrid.innerHTML = cat.sizes.map(entry => {
                const isSelected = pickerState.size === entry.size;
                return `
                    <button type="button"
                        class="size-chip${isSelected ? ' selected' : ''}"
                        data-picker-size="${escapeHTML(entry.size)}"
                        aria-pressed="${isSelected ? 'true' : 'false'}">
                        <span class="size-chip-name">${escapeHTML(entry.size)}</span>
                        <span class="size-chip-dim">${entry.widthCm} × ${entry.lengthCm} cm</span>
                    </button>
                `;
            }).join('');
        }

        const spec = pickerState.size ? findSizeSpec(pickerState.category, pickerState.size) : null;
        const selectionSubtotal = pickerState.quantity * UNIT_PRICE;

        if (pickerAddPrice) {
            pickerAddPrice.textContent = formatBRL(selectionSubtotal);
        }

        if (pickerSelectionInfo) {
            if (spec) {
                pickerSelectionInfo.innerHTML = `<strong>${pickerState.quantity}x ${escapeHTML(cat.label)} ${escapeHTML(spec.size)}</strong> <span>(${spec.widthCm} × ${spec.lengthCm} cm)</span>`;
            } else {
                pickerSelectionInfo.textContent = 'Selecione um tamanho acima para adicionar ao carrinho';
            }
        }
    };

    // --- Renderização do Carrinho com Preço Dinâmico (R$ 65,00) ---
    const renderCart = () => {
        const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);
        const totalAmount = totalQty * UNIT_PRICE;

        if (summaryTotalPill) {
            summaryTotalPill.textContent = `${totalQty} ${totalQty === 1 ? 'camisa' : 'camisas'}`;
        }
        if (cartTotalPrice) {
            cartTotalPrice.textContent = formatBRL(totalAmount);
        }
        if (cartUnitBreakdown) {
            cartUnitBreakdown.textContent = totalQty > 0
                ? `${totalQty} ${totalQty === 1 ? 'camisa' : 'camisas'} × ${formatBRL(UNIT_PRICE)}`
                : `${formatBRL(UNIT_PRICE)} por camisa`;
        }

        if (!cartList) return;

        if (cart.length === 0) {
            cartList.innerHTML = '<div class="order-summary-empty">Seu carrinho está vazio. Escolha um tamanho acima e clique em "Adicionar ao Carrinho".</div>';
            return;
        }

        cartList.innerHTML = cart.map((item, idx) => {
            const cat = UNIFORM_CATALOG[item.category];
            const spec = findSizeSpec(item.category, item.size);
            const subtotal = item.quantity * UNIT_PRICE;

            return `
                <div class="cart-item-row" data-cart-index="${idx}">
                    <div class="cart-item-main">
                        <span class="size-badge-cell">${escapeHTML(item.size)}</span>
                        <div class="cart-item-info">
                            <strong>${escapeHTML(cat.label)} — Tam. ${escapeHTML(item.size)}</strong>
                            <div class="order-summary-dim">${spec.widthCm} × ${spec.lengthCm} cm • ${formatBRL(UNIT_PRICE)} cada</div>
                        </div>
                        <button type="button" class="btn-cart-remove" data-cart-action="remove" data-cart-index="${idx}" title="Remover camisa" aria-label="Remover ${escapeHTML(cat.label)} ${escapeHTML(item.size)}">
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            </svg>
                        </button>
                    </div>

                    <div class="cart-item-bottom">
                        <div class="qty-stepper cart-stepper">
                            <button type="button" class="qty-btn" data-cart-action="dec" data-cart-index="${idx}" aria-label="Diminuir quantidade">−</button>
                            <span class="cart-qty-value">${item.quantity}</span>
                            <button type="button" class="qty-btn" data-cart-action="inc" data-cart-index="${idx}" aria-label="Aumentar quantidade">+</button>
                        </div>
                        <strong class="cart-item-subtotal">${formatBRL(subtotal)}</strong>
                    </div>
                </div>
            `;
        }).join('');
    };

    // --- Eventos da Tabela de Medidas ---
    measureTabs.forEach(btn => {
        btn.addEventListener('click', () => {
            activeMeasureTab = btn.dataset.category;
            renderMeasureTable();
        });
    });

    // --- Eventos do Seletor de Camisas ---
    pickerCatButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const nextCat = btn.dataset.pickerCategory;
            if (pickerState.category !== nextCat) {
                pickerState.category = nextCat;
                pickerState.size = '';
                renderPicker();
            }
        });
    });

    if (pickerSizeGrid) {
        pickerSizeGrid.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-picker-size]');
            if (!chip) return;
            pickerState.size = chip.dataset.pickerSize;
            clearFeedback();
            renderPicker();
        });
    }

    if (pickerQtyDec) {
        pickerQtyDec.addEventListener('click', () => {
            pickerState.quantity = Math.max(1, pickerState.quantity - 1);
            renderPicker();
        });
    }

    if (pickerQtyInc) {
        pickerQtyInc.addEventListener('click', () => {
            pickerState.quantity = Math.min(100, pickerState.quantity + 1);
            renderPicker();
        });
    }

    if (pickerQtyInput) {
        pickerQtyInput.addEventListener('change', () => {
            const parsed = parseInt(pickerQtyInput.value, 10);
            pickerState.quantity = Number.isInteger(parsed) ? Math.min(100, Math.max(1, parsed)) : 1;
            renderPicker();
        });
    }

    if (addToCartBtn) {
        addToCartBtn.addEventListener('click', () => {
            if (!pickerState.size) {
                showFeedback('Escolha um tamanho antes de adicionar ao carrinho.', 'error');
                return;
            }
            const cat = UNIFORM_CATALOG[pickerState.category];
            const addedQty = pickerState.quantity;
            const addedSize = pickerState.size;

            addToCart(pickerState.category, addedSize, addedQty);
            pickerState.size = '';
            pickerState.quantity = 1;
            renderPicker();

            showToast(`${addedQty}x ${cat.label} (${addedSize}) adicionada ao carrinho!`);
        });
    }

    // --- Eventos do Carrinho (+, -, Remover) ---
    if (cartList) {
        cartList.addEventListener('click', (e) => {
            const trigger = e.target.closest('[data-cart-action]');
            if (!trigger) return;

            const action = trigger.dataset.cartAction;
            const idx = Number(trigger.dataset.cartIndex);
            const item = cart[idx];
            if (!item) return;

            if (action === 'inc') {
                item.quantity = Math.min(100, item.quantity + 1);
            } else if (action === 'dec') {
                if (item.quantity > 1) {
                    item.quantity -= 1;
                } else {
                    cart.splice(idx, 1);
                }
            } else if (action === 'remove') {
                cart.splice(idx, 1);
            }
            renderCart();
        });
    }

    // --- Checkbox: Sou maior de idade ---
    const syncAdultToggle = () => {
        const isAdult = !!isAdultCheckbox?.checked;
        if (responsibleGroup) {
            responsibleGroup.style.display = isAdult ? 'none' : 'flex';
        }
        if (responsibleInput) {
            responsibleInput.required = !isAdult;
            if (isAdult) responsibleInput.value = '';
        }
    };

    if (isAdultCheckbox) {
        isAdultCheckbox.addEventListener('change', syncAdultToggle);
    }

    // --- Máscara de Telefone ---
    if (phoneInput) {
        phoneInput.addEventListener('input', (e) => {
            let value = e.target.value.replace(/\D/g, '');
            if (value.length > 11) value = value.slice(0, 11);

            if (value.length === 0) {
                e.target.value = '';
            } else if (value.length <= 2) {
                e.target.value = `(${value}`;
            } else if (value.length <= 6) {
                e.target.value = `(${value.slice(0, 2)}) ${value.slice(2)}`;
            } else if (value.length <= 10) {
                e.target.value = `(${value.slice(0, 2)}) ${value.slice(2, 6)}-${value.slice(6)}`;
            } else {
                e.target.value = `(${value.slice(0, 2)}) ${value.slice(2, 7)}-${value.slice(7)}`;
            }
        });
    }

    // --- Envio do Formulário ---
    if (orderForm) {
        orderForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearFeedback();

            if (ordersClosed || hasReachedCloseCutoff()) {
                lockOrdersUI({ openPopup: true });
                return;
            }

            // Se o carrinho estiver vazio mas o usuário já selecionou um tamanho no seletor, inclui automaticamente
            if (cart.length === 0 && pickerState.size) {
                addToCart(pickerState.category, pickerState.size, pickerState.quantity);
                pickerState.size = '';
                pickerState.quantity = 1;
                renderPicker();
            }

            if (cart.length === 0) {
                showFeedback('Adicione ao menos uma camisa ao carrinho antes de confirmar o pedido.', 'error');
                return;
            }

            const pathfinderName = document.getElementById('order-pathfinder-name')?.value.trim() || '';
            const isAdult = !!isAdultCheckbox?.checked;
            const responsibleName = isAdult ? 'Maior de idade' : (responsibleInput?.value.trim() || '');
            const phone = phoneInput?.value.trim() || '';
            const confirmedMeasurements = !!document.getElementById('confirm-measurements')?.checked;

            const payload = {
                pathfinderName,
                isAdult,
                responsibleName,
                phone,
                confirmedMeasurements,
                items: cart.map(item => ({
                    category: item.category,
                    size: item.size,
                    quantity: item.quantity
                }))
            };

            submitBtn.disabled = true;
            submitText.textContent = 'Registrando pedido...';
            submitSpinner.style.display = 'block';

            try {
                const response = await fetch('/api/public/uniform-orders', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                const resData = await response.json().catch(() => ({}));
                if (response.status === 403 && resData.ordersClosed) {
                    lockOrdersUI({ openPopup: true });
                    return;
                }
                if (!response.ok || !resData.success) {
                    throw new Error(resData.error || 'Não foi possível registrar seu pedido. Tente novamente.');
                }

                renderSuccessConfirmation(resData.order);
            } catch (err) {
                console.error('[UNIFORM-LP] Erro ao enviar pedido:', err);
                showFeedback(err.message || 'Erro de conexão com o servidor.', 'error');
            } finally {
                submitBtn.disabled = false;
                submitText.textContent = 'Confirmar Pedido de Uniforme';
                submitSpinner.style.display = 'none';
            }
        });
    }

    const renderSuccessConfirmation = (order) => {
        if (!orderForm || !successCard) return;

        if (successProtocol) {
            successProtocol.textContent = `PROTOCOLO #${order.protocol}`;
        }

        if (successMeta) {
            const responsibleLabel = (order.isAdult || !order.responsibleName)
                ? 'Maior de idade'
                : order.responsibleName;
            successMeta.innerHTML = `
                <div>
                    <span>Desbravador</span>
                    <strong>${escapeHTML(order.pathfinderName)}</strong>
                </div>
                <div>
                    <span>Responsável</span>
                    <strong>${escapeHTML(responsibleLabel)}</strong>
                </div>
                <div>
                    <span>Telefone / WhatsApp</span>
                    <strong>${escapeHTML(order.phone)}</strong>
                </div>
                <div>
                    <span>Quantidade Total</span>
                    <strong>${order.totalQuantity} ${order.totalQuantity === 1 ? 'camisa' : 'camisas'}</strong>
                </div>
            `;
        }

        if (successItemsList) {
            successItemsList.innerHTML = (order.items || []).map(item => {
                const sub = item.subtotal ?? (item.quantity * (order.unitPrice || UNIT_PRICE));
                return `
                    <div class="success-item-row">
                        <div>
                            <strong>${item.quantity}x ${escapeHTML(item.categoryLabel)} — ${escapeHTML(item.size)}</strong>
                            <div class="order-summary-dim">Largura ${item.widthCm} cm × Comprimento ${item.lengthCm} cm</div>
                        </div>
                        <strong class="success-item-price">${formatBRL(sub)}</strong>
                    </div>
                `;
            }).join('');
        }

        if (successTotalPrice) {
            const total = order.totalAmount ?? (order.totalQuantity * UNIT_PRICE);
            successTotalPrice.textContent = formatBRL(total);
        }

        orderForm.style.display = 'none';
        successCard.style.display = 'flex';
        successCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    if (newOrderBtn) {
        newOrderBtn.addEventListener('click', () => {
            if (ordersClosed || hasReachedCloseCutoff()) {
                lockOrdersUI({ openPopup: true });
                return;
            }
            if (orderForm) orderForm.reset();
            syncAdultToggle();
            cart = [];
            pickerState = { category: 'infantil', size: '', quantity: 1 };
            clearFeedback();
            renderPicker();
            renderCart();
            if (successCard) successCard.style.display = 'none';
            if (orderForm) orderForm.style.display = 'flex';
        });
    }

    // --- Botão Voltar ao Topo ---
    if (backToTopBtn) {
        window.addEventListener('scroll', () => {
            backToTopBtn.style.display = window.scrollY > 300 ? 'flex' : 'none';
        });
        backToTopBtn.addEventListener('click', () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    const syncOrderWindowWithServer = async () => {
        try {
            const res = await fetch('/api/public/order-status', { cache: 'no-store' });
            if (!res.ok) return;
            const status = await res.json();
            if (status.serverTime) {
                const srvMs = Date.parse(status.serverTime);
                if (!Number.isNaN(srvMs)) {
                    serverOffsetMs = srvMs - Date.now();
                }
            }
            if (status.closesAt) {
                const clsMs = Date.parse(status.closesAt);
                closesAtMs = Number.isNaN(clsMs) ? null : clsMs;
            } else {
                closesAtMs = null;
            }
            if (status.open === false) {
                lockOrdersUI({ openPopup: true });
            } else {
                if (ordersClosed) unlockOrdersUI();
                scheduleExactCloseCutoff();
            }
        } catch {
            // Sem resposta do servidor, mantém o estado atual
        }
    };

    // Inicialização
    syncAdultToggle();
    renderMeasureTable();
    renderPicker();
    renderCart();

    if (hasReachedCloseCutoff()) {
        lockOrdersUI({ openPopup: true });
    } else {
        scheduleExactCloseCutoff();
    }
    syncOrderWindowWithServer();
})();
