const path = require('node:path');
const xlsx = require('xlsx');
const PDFDocument = require('pdfkit');
const { UNIFORM_UNIT_PRICE, UNIFORM_CATEGORIES, formatOrderProtocol } = require('./uniformCatalog');
const {
    PDF_PAGE_OPTIONS,
    PDF_MARGIN,
    PDF_FOOTER_RESERVE,
    COLORS,
    getFactoryColumns,
    getDetailedColumns,
    computeKpiBoxes,
    applyExcelLandscapeSetup,
    injectExcelLandscapePageSetup
} = require('./reportLayout');
const {
    drawFactoryLetterhead,
    drawCompleteHeader,
    getKpisForMode,
    getFactorySectionTitle
} = require('./factoryHeader');
const {
    createPaginator,
    drawPageFooters
} = require('./pdfPagination');

const formatBRL = (value) => {
    const num = Number(value) || 0;
    return `R$ ${num.toFixed(2).replace('.', ',')}`;
};

const formatDateTimeBR = (isoValue) => {
    if (!isoValue) return '-';
    const d = new Date(isoValue);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
};

const normalizeOrderRow = (row) => {
    const items = Array.isArray(row.items)
        ? row.items
        : (typeof row.items === 'string' ? JSON.parse(row.items) : []);
    const totalQuantity = Number(row.total_quantity ?? row.totalQuantity) || items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
    const unitPrice = Number(row.unit_price ?? row.unitPrice) || UNIFORM_UNIT_PRICE;
    const totalAmount = Number(row.total_amount ?? row.totalAmount) || Number((totalQuantity * unitPrice).toFixed(2));
    const responsibleRaw = row.responsible_name ?? row.responsibleName ?? null;
    const isAdult = Boolean(row.is_adult ?? row.isAdult) || !responsibleRaw || responsibleRaw === 'Maior de idade';

    return {
        id: Number(row.id),
        protocol: formatOrderProtocol(row.id),
        pathfinderName: String(row.pathfinder_name ?? row.pathfinderName ?? ''),
        isAdult,
        responsibleName: isAdult ? 'Maior de idade' : String(responsibleRaw),
        phone: String(row.phone ?? ''),
        items: items.map(item => {
            const qty = Number(item.quantity) || 0;
            const cat = String(item.category || '').toLowerCase();
            const size = String(item.size || '').toUpperCase();
            const catSpec = UNIFORM_CATEGORIES[cat];
            const sizeSpec = catSpec?.sizes.find(s => s.size === size);
            return {
                category: cat,
                categoryLabel: item.categoryLabel || catSpec?.label || cat,
                size,
                widthCm: item.widthCm ?? sizeSpec?.widthCm ?? null,
                lengthCm: item.lengthCm ?? sizeSpec?.lengthCm ?? null,
                quantity: qty,
                unitPrice: Number(item.unitPrice) || unitPrice,
                subtotal: Number(item.subtotal) || Number((qty * unitPrice).toFixed(2))
            };
        }),
        totalQuantity,
        unitPrice,
        totalAmount,
        createdAt: row.created_at ?? row.createdAt ?? null
    };
};

const normalizeSearch = (value) => String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const filterAndSummarizeOrders = (rawRows = [], filters = {}) => {
    const allOrders = rawRows.map(normalizeOrderRow);

    const search = normalizeSearch(filters.search);
    const category = String(filters.category || '').trim().toLowerCase();
    const size = String(filters.size || '').trim().toUpperCase();
    const ageGroup = String(filters.ageGroup || '').trim().toLowerCase(); // '' | 'adult' | 'minor'
    const dateFrom = String(filters.dateFrom || '').trim();
    const dateTo = String(filters.dateTo || '').trim();
    const sort = String(filters.sort || 'newest').trim().toLowerCase();

    const filtered = allOrders.filter(order => {
        if (search) {
            const haystack = normalizeSearch([
                order.protocol,
                order.pathfinderName,
                order.responsibleName,
                order.phone,
                order.phone.replace(/\D/g, ''),
                ...order.items.map(i => `${i.categoryLabel} ${i.size}`)
            ].join(' '));
            if (!haystack.includes(search)) return false;
        }

        if (ageGroup === 'adult' && !order.isAdult) return false;
        if (ageGroup === 'minor' && order.isAdult) return false;

        if (category && category !== 'all') {
            if (!order.items.some(i => i.category === category)) return false;
        }

        if (size && size !== 'ALL') {
            if (!order.items.some(i => i.size === size && (!category || category === 'all' || i.category === category))) {
                return false;
            }
        }

        if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom) && order.createdAt) {
            const orderDate = new Date(order.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
            if (orderDate < dateFrom) return false;
        }

        if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo) && order.createdAt) {
            const orderDate = new Date(order.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
            if (orderDate > dateTo) return false;
        }

        return true;
    });

    const sorted = [...filtered].sort((a, b) => {
        if (sort === 'oldest') return a.id - b.id;
        if (sort === 'name') return a.pathfinderName.localeCompare(b.pathfinderName, 'pt-BR');
        if (sort === 'qty_desc') return b.totalQuantity - a.totalQuantity || b.id - a.id;
        if (sort === 'amount_desc') return b.totalAmount - a.totalAmount || b.id - a.id;
        return b.id - a.id; // newest
    });

    // Calcula resumo consolidado (global + filtrado)
    const buildSummary = (ordersList, onlyMatchingItems = false) => {
        const sizeMap = new Map();
        for (const cat of Object.values(UNIFORM_CATEGORIES)) {
            for (const entry of cat.sizes) {
                sizeMap.set(`${cat.key}:${entry.size}`, {
                    category: cat.key,
                    categoryLabel: cat.label,
                    size: entry.size,
                    widthCm: entry.widthCm,
                    lengthCm: entry.lengthCm,
                    quantity: 0,
                    amount: 0
                });
            }
        }

        let totalPieces = 0;
        let totalAmount = 0;
        let infantilPieces = 0;
        let adultoPieces = 0;
        let adultRespondents = 0;
        let minorRespondents = 0;

        for (const order of ordersList) {
            if (order.isAdult) adultRespondents += 1;
            else minorRespondents += 1;

            for (const item of order.items) {
                if (onlyMatchingItems) {
                    if (category && category !== 'all' && item.category !== category) continue;
                    if (size && size !== 'ALL' && item.size !== size) continue;
                }
                const qty = item.quantity;
                const amt = Number((qty * (item.unitPrice || UNIFORM_UNIT_PRICE)).toFixed(2));
                totalPieces += qty;
                totalAmount += amt;
                if (item.category === 'infantil') infantilPieces += qty;
                if (item.category === 'adulto') adultoPieces += qty;
                const key = `${item.category}:${item.size}`;
                if (sizeMap.has(key)) {
                    const entry = sizeMap.get(key);
                    entry.quantity += qty;
                    entry.amount = Number((entry.amount + amt).toFixed(2));
                }
            }
        }

        return {
            totalOrders: ordersList.length,
            totalPieces,
            infantilPieces,
            adultoPieces,
            adultRespondents,
            minorRespondents,
            unitPrice: UNIFORM_UNIT_PRICE,
            totalAmount: Number(totalAmount.toFixed(2)),
            allSizes: Array.from(sizeMap.values()),
            bySize: Array.from(sizeMap.values()).filter(e => e.quantity > 0)
        };
    };

    const hasItemFilter = Boolean((category && category !== 'all') || (size && size !== 'ALL'));

    return {
        orders: sorted,
        summary: buildSummary(sorted, hasItemFilter),
        overall: buildSummary(allOrders, false),
        appliedFilters: {
            search: filters.search || '',
            category: category || '',
            size: size || '',
            ageGroup: ageGroup || '',
            dateFrom,
            dateTo,
            sort
        }
    };
};

const buildExcelBuffer = (reportData) => {
    const { orders, summary, appliedFilters } = reportData;
    const wb = xlsx.utils.book_new();

    const catFilter = appliedFilters.category;
    const sizeFilter = appliedFilters.size;

    // Aba 1: Pedidos Detalhados
    const detailedRows = [];
    for (const order of orders) {
        const items = order.items.filter(item => {
            if (catFilter && catFilter !== 'all' && item.category !== catFilter) return false;
            if (sizeFilter && sizeFilter !== 'ALL' && item.size !== sizeFilter) return false;
            return true;
        });
        for (const item of items) {
            detailedRows.push({
                Protocolo: order.protocol,
                Desbravador: order.pathfinderName,
                Responsavel: order.responsibleName,
                Maior_de_Idade: order.isAdult ? 'Sim' : 'Não',
                WhatsApp: order.phone,
                Modelo: item.categoryLabel,
                Tamanho: item.size,
                Medidas: item.widthCm && item.lengthCm ? `${item.widthCm} x ${item.lengthCm} cm` : '-',
                Quantidade: item.quantity,
                Valor_Unitario: item.unitPrice,
                Subtotal: item.subtotal,
                Data_Envio: formatDateTimeBR(order.createdAt)
            });
        }
    }

    if (detailedRows.length === 0) {
        detailedRows.push({
            Protocolo: '-',
            Desbravador: 'Nenhum pedido encontrado para os filtros aplicados',
            Responsavel: '',
            Maior_de_Idade: '',
            WhatsApp: '',
            Modelo: '',
            Tamanho: '',
            Medidas: '',
            Quantidade: 0,
            Valor_Unitario: 0,
            Subtotal: 0,
            Data_Envio: ''
        });
    }

    const wsDetailed = xlsx.utils.json_to_sheet(detailedRows);
    wsDetailed['!cols'] = [
        { wch: 12 }, { wch: 28 }, { wch: 26 }, { wch: 15 },
        { wch: 18 }, { wch: 20 }, { wch: 10 }, { wch: 16 },
        { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 20 }
    ];
    applyExcelLandscapeSetup(wsDetailed);
    xlsx.utils.book_append_sheet(wb, wsDetailed, 'Pedidos Detalhados');

    // Aba 2: Resumo Consolidado (Fábrica)
    const factoryRows = summary.bySize.map(entry => ({
        Modelo: entry.categoryLabel,
        Tamanho: entry.size,
        Largura_cm: entry.widthCm,
        Comprimento_cm: entry.lengthCm,
        Quantidade_Total: entry.quantity,
        Valor_Total: entry.amount
    }));
    factoryRows.push({
        Modelo: 'TOTAL GERAL',
        Tamanho: '',
        Largura_cm: '',
        Comprimento_cm: '',
        Quantidade_Total: summary.totalPieces,
        Valor_Total: summary.totalAmount
    });

    const wsFactory = xlsx.utils.json_to_sheet(factoryRows);
    wsFactory['!cols'] = [
        { wch: 22 }, { wch: 12 }, { wch: 13 }, { wch: 16 }, { wch: 18 }, { wch: 15 }
    ];
    applyExcelLandscapeSetup(wsFactory);
    xlsx.utils.book_append_sheet(wb, wsFactory, 'Resumo Fabrica');

    const rawBuffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    return injectExcelLandscapePageSetup(rawBuffer, xlsx);
};

const buildPdfBuffer = (reportData, mode = 'complete') => new Promise((resolve, reject) => {
    const { orders, summary, appliedFilters } = reportData;
    const isFactory = mode === 'factory';
    const doc = new PDFDocument(PDF_PAGE_OPTIONS);
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const margin = PDF_MARGIN;
    const pageWidth = doc.page.width - margin * 2;
    const paginator = createPaginator(doc, { margin, footerReserve: PDF_FOOTER_RESERVE });
    const logoPath = path.join(__dirname, '..', 'public', 'logo.png');

    let cursorY = isFactory
        ? drawFactoryLetterhead(doc, { margin, pageWidth, logoPath, colors: COLORS })
        : drawCompleteHeader(doc, {
            margin,
            pageWidth,
            logoPath,
            colors: COLORS,
            generatedAtText: formatDateTimeBR(new Date().toISOString())
        });

    // Filtros ativos (se houver)
    const filterTags = [];
    if (appliedFilters.search) filterTags.push(`Busca: "${appliedFilters.search}"`);
    if (appliedFilters.category && appliedFilters.category !== 'all') {
        filterTags.push(`Modelo: ${appliedFilters.category === 'infantil' ? 'Infantil' : 'Adulto'}`);
    }
    if (appliedFilters.size && appliedFilters.size !== 'ALL') filterTags.push(`Tamanho: ${appliedFilters.size}`);
    if (appliedFilters.ageGroup === 'adult') filterTags.push('Somente maiores de idade');
    if (appliedFilters.ageGroup === 'minor') filterTags.push('Somente menores (com responsável)');
    if (appliedFilters.dateFrom) filterTags.push(`De: ${appliedFilters.dateFrom}`);
    if (appliedFilters.dateTo) filterTags.push(`Até: ${appliedFilters.dateTo}`);

    if (filterTags.length > 0) {
        const filterText = `Filtros aplicados: ${filterTags.join(' | ')}`;
        doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8.5);
        const filterHeight = doc.heightOfString(filterText, { width: pageWidth });
        doc.text(filterText, margin, cursorY, { width: pageWidth });
        cursorY += filterHeight + 10;
    }

    // Caixas de resumo (KPIs) — no modo fábrica, sem contagem de respostas do formulário
    const kpis = getKpisForMode(summary, mode, formatBRL);
    const kpiBoxes = computeKpiBoxes(margin, pageWidth, kpis.length, 12);
    kpis.forEach((kpi, i) => {
        const { x, w } = kpiBoxes[i];
        doc.roundedRect(x, cursorY, w, 46, 6).fillAndStroke(COLORS.kpiBg, COLORS.border);
        doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5)
            .text(kpi.label, x + 10, cursorY + 9, { width: w - 20, lineBreak: false });
        doc.fillColor(kpi.highlight ? COLORS.accent : COLORS.dark).font('Helvetica-Bold').fontSize(13)
            .text(kpi.value, x + 10, cursorY + 23, { width: w - 20, lineBreak: false });
    });

    cursorY += 60;

    const drawHeaderRow = (cols, atY = cursorY) => {
        doc.rect(margin, atY, pageWidth, 20).fill(COLORS.tableHeadBg);
        doc.fillColor(COLORS.white).font('Helvetica-Bold').fontSize(8.5);
        cols.forEach(c => {
            doc.text(c.title, c.x + 6, atY + 6, { width: c.w - 12, align: c.align || 'left', lineBreak: false });
        });
        return atY + 20;
    };

    // Seção 1: Tabela Consolidada por Tamanho (Fábrica)
    cursorY = paginator.ensureSpace(cursorY, 64);
    doc.fillColor(COLORS.dark).font('Helvetica-Bold').fontSize(12)
        .text(
            isFactory ? getFactorySectionTitle() : 'Resumo Consolidado por Tamanho (Fábrica)',
            margin,
            cursorY,
            { width: pageWidth, lineBreak: false }
        );
    cursorY += 18;

    const fCols = getFactoryColumns(margin, pageWidth);
    cursorY = drawHeaderRow(fCols, cursorY);

    if (summary.bySize.length === 0) {
        doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9)
            .text('Nenhuma camisa registrada para os filtros selecionados.', margin + 6, cursorY + 6, { width: pageWidth - 12, lineBreak: false });
        cursorY += 24;
    } else {
        summary.bySize.forEach((entry, idx) => {
            cursorY = paginator.ensureSpace(cursorY, 20, (topY) => drawHeaderRow(fCols, topY));
            if (idx % 2 === 1) {
                doc.rect(margin, cursorY, pageWidth, 20).fill(COLORS.zebra);
            }
            doc.fillColor(COLORS.dark).font('Helvetica').fontSize(9)
                .text(entry.categoryLabel, fCols[0].x + 6, cursorY + 5, { width: fCols[0].w - 12, lineBreak: false });
            doc.font('Helvetica-Bold')
                .text(entry.size, fCols[1].x + 6, cursorY + 5, { width: fCols[1].w - 12, lineBreak: false });
            doc.font('Helvetica').fillColor(COLORS.muted)
                .text(`${entry.widthCm} x ${entry.lengthCm} cm`, fCols[2].x + 6, cursorY + 5, { width: fCols[2].w - 12, lineBreak: false });
            doc.fillColor(COLORS.dark).font('Helvetica-Bold')
                .text(`${entry.quantity}`, fCols[3].x + 6, cursorY + 5, { width: fCols[3].w - 12, align: 'right', lineBreak: false });
            doc.text(formatBRL(entry.amount), fCols[4].x + 6, cursorY + 5, { width: fCols[4].w - 12, align: 'right', lineBreak: false });
            doc.moveTo(margin, cursorY + 20).lineTo(margin + pageWidth, cursorY + 20).strokeColor(COLORS.border).lineWidth(0.5).stroke();
            cursorY += 20;
        });

        cursorY = paginator.ensureSpace(cursorY, 24, (topY) => drawHeaderRow(fCols, topY));
        doc.rect(margin, cursorY, pageWidth, 22).fill(COLORS.totalBg);
        doc.fillColor(COLORS.dark).font('Helvetica-Bold').fontSize(9.5)
            .text('TOTAL GERAL', fCols[0].x + 6, cursorY + 6, { width: fCols[0].w + fCols[1].w + fCols[2].w - 12, lineBreak: false });
        doc.text(`${summary.totalPieces} camisa(s)`, fCols[3].x + 6, cursorY + 6, { width: fCols[3].w - 12, align: 'right', lineBreak: false });
        doc.fillColor(COLORS.accent)
            .text(formatBRL(summary.totalAmount), fCols[4].x + 6, cursorY + 6, { width: fCols[4].w - 12, align: 'right', lineBreak: false });
        cursorY += 30;
    }

    // Seção 2: Pedidos Detalhados (apenas no relatório completo)
    if (!isFactory) {
        cursorY = paginator.ensureSpace(cursorY, 66);
        doc.fillColor(COLORS.dark).font('Helvetica-Bold').fontSize(12)
            .text(`Detalhamento por Pedido (${orders.length})`, margin, cursorY, { width: pageWidth, lineBreak: false });
        cursorY += 18;

        const dCols = getDetailedColumns(margin, pageWidth);
        const colByKey = Object.fromEntries(dCols.map(c => [c.key, c]));
        cursorY = drawHeaderRow(dCols, cursorY);

        const catFilter = appliedFilters.category;
        const sizeFilter = appliedFilters.size;

        if (orders.length === 0) {
            doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9)
                .text('Nenhum pedido encontrado.', margin + 6, cursorY + 6, { width: pageWidth - 12, lineBreak: false });
            cursorY += 24;
        } else {
            orders.forEach((order, idx) => {
                const matchingItems = order.items.filter(item => {
                    if (catFilter && catFilter !== 'all' && item.category !== catFilter) return false;
                    if (sizeFilter && sizeFilter !== 'ALL' && item.size !== sizeFilter) return false;
                    return true;
                });
                const shirtsText = matchingItems.map(i => `${i.quantity}x ${i.category === 'infantil' ? 'Inf.' : 'Ad.'} ${i.size}`).join(', ');
                const orderSubtotal = matchingItems.reduce((sum, i) => sum + i.subtotal, 0);
                const respLine = order.isAdult ? 'Maior de idade' : `Resp.: ${order.responsibleName}`;
                const dateText = formatDateTimeBR(order.createdAt);

                doc.font('Helvetica-Bold').fontSize(8.5);
                const nameHeight = doc.heightOfString(order.pathfinderName || '-', { width: colByKey.person.w - 12 });
                doc.font('Helvetica').fontSize(7.5);
                const respHeight = doc.heightOfString(respLine, { width: colByKey.person.w - 12 });
                doc.font('Helvetica').fontSize(8);
                const shirtsHeight = doc.heightOfString(shirtsText || '-', { width: colByKey.shirts.w - 12 });
                const rowH = Math.max(26, Math.max(nameHeight + respHeight + 2, shirtsHeight) + 10);

                cursorY = paginator.ensureSpace(cursorY, rowH, (topY) => drawHeaderRow(dCols, topY));

                if (idx % 2 === 1) {
                    doc.rect(margin, cursorY, pageWidth, rowH).fill(COLORS.zebra);
                }

                doc.fillColor(COLORS.dark).font('Helvetica-Bold').fontSize(8)
                    .text(`#${order.protocol}`, colByKey.protocol.x + 6, cursorY + 6, { width: colByKey.protocol.w - 10, lineBreak: false });
                doc.font('Helvetica-Bold').fontSize(8.5)
                    .text(order.pathfinderName, colByKey.person.x + 6, cursorY + 5, { width: colByKey.person.w - 12 });
                doc.fillColor(COLORS.muted).font('Helvetica').fontSize(7.5)
                    .text(respLine, colByKey.person.x + 6, cursorY + 5 + nameHeight + 1, { width: colByKey.person.w - 12 });
                doc.fillColor(COLORS.dark).font('Helvetica').fontSize(8)
                    .text(order.phone, colByKey.phone.x + 6, cursorY + 6, { width: colByKey.phone.w - 10, lineBreak: false });
                doc.font('Helvetica').fontSize(8)
                    .text(shirtsText || '-', colByKey.shirts.x + 6, cursorY + 6, { width: colByKey.shirts.w - 12 });
                doc.fillColor(COLORS.muted).font('Helvetica').fontSize(7.5)
                    .text(dateText, colByKey.date.x + 6, cursorY + 6, { width: colByKey.date.w - 10, lineBreak: false });
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(COLORS.accent)
                    .text(formatBRL(orderSubtotal), colByKey.total.x + 6, cursorY + 6, { width: colByKey.total.w - 12, align: 'right', lineBreak: false });

                doc.moveTo(margin, cursorY + rowH).lineTo(margin + pageWidth, cursorY + rowH).strokeColor(COLORS.border).lineWidth(0.5).stroke();
                cursorY += rowH;
            });
        }
    }

    drawPageFooters(doc, { margin, pageWidth, muted: COLORS.muted, mode });
    doc.end();
});

module.exports = {
    normalizeOrderRow,
    filterAndSummarizeOrders,
    buildExcelBuffer,
    buildPdfBuffer,
    formatBRL
};
