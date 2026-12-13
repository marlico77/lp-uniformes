const path = require('node:path');
const fs = require('node:fs');
const xlsx = require('xlsx');
const PDFDocument = require('pdfkit');
const { UNIFORM_UNIT_PRICE, UNIFORM_CATEGORIES, formatOrderProtocol } = require('./uniformCatalog');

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
    xlsx.utils.book_append_sheet(wb, wsFactory, 'Resumo Fabrica');

    return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
};

const buildPdfBuffer = (reportData, mode = 'complete') => new Promise((resolve, reject) => {
    const { orders, summary, appliedFilters } = reportData;
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const accent = '#e50914';
    const dark = '#141414';
    const muted = '#666666';
    const border = '#e2e2e2';
    const pageWidth = doc.page.width - 80;

    // Cabeçalho institucional
    const logoPath = path.join(__dirname, '..', 'public', 'logo.png');
    if (fs.existsSync(logoPath)) {
        try {
            doc.image(logoPath, 40, 36, { width: 42 });
        } catch { /* ignora erro de imagem */ }
    }

    doc.fillColor(dark).font('Helvetica-Bold').fontSize(16)
        .text('Clube de Desbravadores Tribo de Davi', 92, 40);
    doc.fillColor(accent).font('Helvetica-Bold').fontSize(11)
        .text(mode === 'factory' ? 'Relatório Consolidado de Uniformes (Fábrica)' : 'Relatório Completo de Pedidos de Uniformes', 92, 60);
    doc.fillColor(muted).font('Helvetica').fontSize(8.5)
        .text(`Gerado em ${formatDateTimeBR(new Date().toISOString())}`, 92, 75);

    doc.moveTo(40, 94).lineTo(40 + pageWidth, 94).strokeColor(accent).lineWidth(1.5).stroke();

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

    let cursorY = 104;
    if (filterTags.length > 0) {
        doc.fillColor(muted).font('Helvetica').fontSize(8.5)
            .text(`Filtros aplicados: ${filterTags.join(' | ')}`, 40, cursorY, { width: pageWidth });
        cursorY = doc.y + 10;
    }

    // Caixas de resumo (KPIs)
    const kpis = [
        { label: 'RESPOSTAS', value: String(summary.totalOrders) },
        { label: 'TOTAL DE CAMISAS', value: String(summary.totalPieces) },
        { label: 'INFANTIL / ADULTO', value: `${summary.infantilPieces} / ${summary.adultoPieces}` },
        { label: 'VALOR TOTAL', value: formatBRL(summary.totalAmount) }
    ];
    const boxGap = 10;
    const boxW = (pageWidth - boxGap * 3) / 4;
    kpis.forEach((kpi, i) => {
        const x = 40 + i * (boxW + boxGap);
        doc.roundedRect(x, cursorY, boxW, 48, 6).fillAndStroke('#f7f7f7', border);
        doc.fillColor(muted).font('Helvetica-Bold').fontSize(7)
            .text(kpi.label, x + 8, cursorY + 9, { width: boxW - 16 });
        doc.fillColor(i === 3 ? accent : dark).font('Helvetica-Bold').fontSize(13)
            .text(kpi.value, x + 8, cursorY + 23, { width: boxW - 16 });
    });

    cursorY += 64;

    const ensureSpace = (neededHeight) => {
        if (cursorY + neededHeight > doc.page.height - 50) {
            doc.addPage();
            cursorY = 44;
        }
    };

    // Seção 1: Resumo Consolidado por Tamanho (Fábrica)
    doc.fillColor(dark).font('Helvetica-Bold').fontSize(12)
        .text('Resumo Consolidado por Tamanho (Fábrica)', 40, cursorY);
    cursorY += 20;

    const fCols = [
        { title: 'Modelo', x: 40, w: 150 },
        { title: 'Tamanho', x: 190, w: 70 },
        { title: 'Medidas', x: 260, w: 115 },
        { title: 'Quantidade', x: 375, w: 80, align: 'right' },
        { title: 'Valor Total', x: 455, w: 100, align: 'right' }
    ];

    const drawHeaderRow = (cols) => {
        doc.rect(40, cursorY, pageWidth, 20).fill('#1c1c1c');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
        cols.forEach(c => {
            doc.text(c.title, c.x + 6, cursorY + 6, { width: c.w - 12, align: c.align || 'left' });
        });
        cursorY += 20;
    };

    drawHeaderRow(fCols);

    if (summary.bySize.length === 0) {
        doc.fillColor(muted).font('Helvetica').fontSize(9)
            .text('Nenhuma camisa registrada para os filtros selecionados.', 46, cursorY + 6);
        cursorY += 24;
    } else {
        summary.bySize.forEach((entry, idx) => {
            ensureSpace(20);
            if (idx % 2 === 1) {
                doc.rect(40, cursorY, pageWidth, 20).fill('#fafafa');
            }
            doc.fillColor(dark).font('Helvetica').fontSize(9);
            doc.text(entry.categoryLabel, fCols[0].x + 6, cursorY + 5, { width: fCols[0].w - 12 });
            doc.font('Helvetica-Bold').text(entry.size, fCols[1].x + 6, cursorY + 5, { width: fCols[1].w - 12 });
            doc.font('Helvetica').fillColor(muted).text(`${entry.widthCm} x ${entry.lengthCm} cm`, fCols[2].x + 6, cursorY + 5, { width: fCols[2].w - 12 });
            doc.fillColor(dark).font('Helvetica-Bold').text(`${entry.quantity}`, fCols[3].x + 6, cursorY + 5, { width: fCols[3].w - 12, align: 'right' });
            doc.text(formatBRL(entry.amount), fCols[4].x + 6, cursorY + 5, { width: fCols[4].w - 12, align: 'right' });
            doc.moveTo(40, cursorY + 20).lineTo(40 + pageWidth, cursorY + 20).strokeColor(border).lineWidth(0.5).stroke();
            cursorY += 20;
        });

        ensureSpace(24);
        doc.rect(40, cursorY, pageWidth, 22).fill('#f2e6e7');
        doc.fillColor(dark).font('Helvetica-Bold').fontSize(9.5)
            .text('TOTAL GERAL', fCols[0].x + 6, cursorY + 6, { width: 320 });
        doc.text(`${summary.totalPieces} camisa(s)`, fCols[3].x + 6, cursorY + 6, { width: fCols[3].w - 12, align: 'right' });
        doc.fillColor(accent).text(formatBRL(summary.totalAmount), fCols[4].x + 6, cursorY + 6, { width: fCols[4].w - 12, align: 'right' });
        cursorY += 32;
    }

    // Seção 2: Pedidos Detalhados (se mode !== 'factory')
    if (mode !== 'factory') {
        ensureSpace(50);
        doc.fillColor(dark).font('Helvetica-Bold').fontSize(12)
            .text(`Detalhamento por Pedido (${orders.length})`, 40, cursorY);
        cursorY += 20;

        const dCols = [
            { title: 'Prot.', x: 40, w: 58 },
            { title: 'Desbravador / Responsável', x: 98, w: 162 },
            { title: 'WhatsApp', x: 260, w: 90 },
            { title: 'Camisas', x: 350, w: 140 },
            { title: 'Total', x: 490, w: 65, align: 'right' }
        ];

        drawHeaderRow(dCols);

        const catFilter = appliedFilters.category;
        const sizeFilter = appliedFilters.size;

        if (orders.length === 0) {
            doc.fillColor(muted).font('Helvetica').fontSize(9)
                .text('Nenhum pedido encontrado.', 46, cursorY + 6);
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

                doc.font('Helvetica').fontSize(8.5);
                const nameHeight = doc.heightOfString(`${order.pathfinderName}\n${respLine}`, { width: dCols[1].w - 10 });
                const shirtsHeight = doc.heightOfString(shirtsText || '-', { width: dCols[3].w - 10 });
                const rowH = Math.max(26, Math.max(nameHeight, shirtsHeight) + 12);

                if (cursorY + rowH > doc.page.height - 46) {
                    doc.addPage();
                    cursorY = 44;
                    drawHeaderRow(dCols);
                }

                if (idx % 2 === 1) {
                    doc.rect(40, cursorY, pageWidth, rowH).fill('#fafafa');
                }

                doc.fillColor(dark).font('Helvetica-Bold').fontSize(8)
                    .text(`#${order.protocol}`, dCols[0].x + 5, cursorY + 6, { width: dCols[0].w - 8 });
                doc.font('Helvetica-Bold').fontSize(8.5)
                    .text(order.pathfinderName, dCols[1].x + 5, cursorY + 5, { width: dCols[1].w - 10 });
                doc.fillColor(muted).font('Helvetica').fontSize(7.5)
                    .text(respLine, dCols[1].x + 5, doc.y + 1, { width: dCols[1].w - 10 });
                doc.fillColor(dark).font('Helvetica').fontSize(8)
                    .text(order.phone, dCols[2].x + 5, cursorY + 6, { width: dCols[2].w - 8 });
                doc.font('Helvetica').fontSize(8)
                    .text(shirtsText || '-', dCols[3].x + 5, cursorY + 6, { width: dCols[3].w - 10 });
                doc.font('Helvetica-Bold').fontSize(8.5).fillColor(accent)
                    .text(formatBRL(orderSubtotal), dCols[4].x + 5, cursorY + 6, { width: dCols[4].w - 8, align: 'right' });

                doc.moveTo(40, cursorY + rowH).lineTo(40 + pageWidth, cursorY + rowH).strokeColor(border).lineWidth(0.5).stroke();
                cursorY += rowH;
            });
        }
    }

    // Numeração de páginas no rodapé
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.fillColor(muted).font('Helvetica').fontSize(8)
            .text(
                `Clube Tribo de Davi • Painel de Uniformes — Página ${i + 1} de ${range.count}`,
                40,
                doc.page.height - 30,
                { width: pageWidth, align: 'center' }
            );
    }

    doc.end();
});

module.exports = {
    normalizeOrderRow,
    filterAndSummarizeOrders,
    buildExcelBuffer,
    buildPdfBuffer,
    formatBRL
};
