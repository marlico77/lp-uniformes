const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const bcrypt = require('bcryptjs');
const xlsx = require('xlsx');

process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.ADMIN_TOKEN_SECRET = 'test-admin-token-secret-1234567890';
process.env.ORDERS_CLOSE_AT = '2099-12-31T23:59:59-03:00';

const {
    UNIFORM_UNIT_PRICE,
    UNIFORM_CATEGORIES,
    validateUniformLpOrder,
    formatOrderProtocol
} = require('../lib/uniformCatalog');

test('scripts parse and HTML DOM IDs are unique', () => {
    const root = path.join(__dirname, '..');
    for (const file of [
        'server.js',
        'database.js',
        'lib/uniformCatalog.js',
        'lib/dbSchema.js',
        'lib/adminAuth.js',
        'lib/adminReports.js',
        'lib/reportLayout.js',
        'lib/factoryHeader.js',
        'lib/pdfPagination.js',
        'lib/orderWindow.js',
        'netlify/functions/uniform-orders.js',
        'netlify/functions/uniform-sizes.js',
        'netlify/functions/order-status.js',
        'netlify/functions/health.js',
        'public/js/uniform-lp.js',
        'public/js/admin.js'
    ]) {
        new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
    }
    for (const htmlFile of ['index.html', 'admin.html']) {
        const html = fs.readFileSync(path.join(root, 'public', htmlFile), 'utf8');
        const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
        assert.equal(new Set(ids).size, ids.length, `${htmlFile} has duplicate IDs`);
    }
});

test('Netlify functions return health, catalog, and persist orders cleanly', async () => {
    const db = require('../database');
    const { resetSchemaCache } = require('../lib/dbSchema');
    const healthFn = require('../netlify/functions/health');
    const sizesFn = require('../netlify/functions/uniform-sizes');
    const ordersFn = require('../netlify/functions/uniform-orders');
    const originalQuery = db.query;
    let nextId = 1;

    resetSchemaCache();
    db.query = async (sql, params = []) => {
        if (sql.includes('CREATE TABLE IF NOT EXISTS uniform_lp_orders')) return { rows: [], rowCount: 0 };
        if (sql.includes('INSERT INTO request_limits')) return { rows: [{ count: 1 }], rowCount: 1 };
        if (sql.includes('INSERT INTO uniform_lp_orders')) {
            return {
                rows: [{
                    id: nextId++,
                    pathfinder_name: params[0],
                    is_adult: params[1],
                    responsible_name: params[2],
                    phone: params[3],
                    items: JSON.parse(params[4]),
                    total_quantity: params[5],
                    unit_price: params[6],
                    total_amount: params[7],
                    confirmed_measurements: params[8],
                    created_at: new Date().toISOString()
                }],
                rowCount: 1
            };
        }
        return { rows: [], rowCount: 0 };
    };

    try {
        const healthRes = await healthFn.handler({ httpMethod: 'GET' });
        assert.equal(healthRes.statusCode, 200);
        assert.equal(JSON.parse(healthRes.body).ok, true);

        const sizesRes = await sizesFn.handler({ httpMethod: 'GET' });
        assert.equal(sizesRes.statusCode, 200);
        assert.equal(JSON.parse(sizesRes.body).unitPrice, 65);

        const orderRes = await ordersFn.handler({
            httpMethod: 'POST',
            headers: { 'x-nf-client-connection-ip': '203.0.113.10' },
            body: JSON.stringify({
                pathfinderName: 'Davi Oliveira',
                responsibleName: 'Ana Paula Oliveira',
                phone: '(11) 91234-5678',
                confirmedMeasurements: true,
                items: [{ category: 'infantil', size: 'N10', quantity: 2 }]
            })
        });
        assert.equal(orderRes.statusCode, 201);
        const body = JSON.parse(orderRes.body);
        assert.equal(body.success, true);
        assert.equal(body.order.protocol, 'UNI-0001');
        assert.equal(body.order.totalAmount, 130);
    } finally {
        db.query = originalQuery;
        resetSchemaCache();
    }
});

test('catalog puts Infantil first, matches measurements, and prices shirts at R$ 65', () => {
    assert.equal(UNIFORM_UNIT_PRICE, 65);
    assert.deepEqual(Object.keys(UNIFORM_CATEGORIES), ['infantil', 'adulto']);
    assert.equal(UNIFORM_CATEGORIES.infantil.sizes.length, 8);
    assert.equal(UNIFORM_CATEGORIES.adulto.sizes.length, 8);
});

test('validateUniformLpOrder merges duplicates and calculates totals server-side', () => {
    const order = validateUniformLpOrder({
        pathfinderName: 'Davi Oliveira',
        responsibleName: 'Ana Paula Oliveira',
        phone: '(11) 91234-5678',
        confirmedMeasurements: true,
        items: [
            { category: 'infantil', size: 'N10', quantity: 2 },
            { category: 'adulto', size: 'M', quantity: 1 }
        ]
    });

    assert.equal(order.totalQuantity, 3);
    assert.equal(order.unitPrice, 65);
    assert.equal(order.totalAmount, 195);
    assert.equal(formatOrderProtocol(12), 'UNI-0012');
});

test('HTTP routes serve LP, admin dashboard, filters, Excel (.xlsx), and PDF exports', async () => {
    const db = require('../database');
    const originalQuery = db.query;
    const stored = [];
    let nextId = 1;

    const adminHash = await bcrypt.hash('SenhaAdmin123', 4);
    const secHash = await bcrypt.hash('SenhaSec123', 4);
    const memberHash = await bcrypt.hash('SenhaMem123', 4);

    db.query = async (sql, params = []) => {
        if (sql.includes('INSERT INTO request_limits')) return { rows: [{ count: 1 }], rowCount: 1 };
        if (sql.includes('FROM users') && sql.includes('LOWER(username)')) {
            const u = String(params[0] || '').toLowerCase();
            if (u === 'admin') return { rows: [{ id: 1, username: 'admin', password_hash: adminHash, role: 'admin' }], rowCount: 1 };
            if (u === 'sec') return { rows: [{ id: 2, username: 'sec', password_hash: secHash, role: 'secretário' }], rowCount: 1 };
            if (u === 'membro') return { rows: [{ id: 3, username: 'membro', password_hash: memberHash, role: 'member' }], rowCount: 1 };
            return { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT account_status FROM users')) {
            return { rows: [{ account_status: 'active' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO uniform_lp_orders')) {
            const row = {
                id: nextId++,
                pathfinder_name: params[0],
                is_adult: params[1],
                responsible_name: params[2],
                phone: params[3],
                items: JSON.parse(params[4]),
                total_quantity: params[5],
                unit_price: params[6],
                total_amount: params[7],
                confirmed_measurements: params[8],
                created_at: new Date().toISOString()
            };
            stored.unshift(row);
            return { rows: [row], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM uniform_lp_orders')) {
            const idx = stored.findIndex(r => r.id === params[0]);
            if (idx === -1) return { rows: [], rowCount: 0 };
            const [removed] = stored.splice(idx, 1);
            return { rows: [{ id: removed.id }], rowCount: 1 };
        }
        if (sql.includes('SELECT') && sql.includes('FROM uniform_lp_orders')) {
            return { rows: stored, rowCount: stored.length };
        }
        return { rows: [], rowCount: 0 };
    };

    const { app } = require('../server');
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;

    try {
        // Páginas estáticas
        for (const route of ['/', '/pedido-uniforme', '/admin', '/admin.css', '/js/admin.js', '/uniform-lp.css', '/js/uniform-lp.js', '/logo.png', '/api/health']) {
            const res = await fetch(base + route);
            assert.equal(res.status, 200, route);
        }

        // Cria 2 pedidos (1 menor infantil + 1 maior adulto)
        const r1 = await fetch(base + '/api/public/uniform-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                pathfinderName: 'Davi Oliveira',
                responsibleName: 'Ana Paula Oliveira',
                phone: '(11) 91234-5678',
                confirmedMeasurements: true,
                items: [{ category: 'infantil', size: 'N8', quantity: 2 }]
            })
        });
        assert.equal(r1.status, 201);

        const r2 = await fetch(base + '/api/public/uniform-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                pathfinderName: 'Carlos Henrique',
                isAdult: true,
                phone: '(11) 98888-7777',
                confirmedMeasurements: true,
                items: [{ category: 'adulto', size: 'G', quantity: 1 }]
            })
        });
        assert.equal(r2.status, 201);

        // Proteção sem login
        assert.equal((await fetch(base + '/api/admin/orders')).status, 401);
        assert.equal((await fetch(base + '/api/admin/export/excel')).status, 401);
        assert.equal((await fetch(base + '/api/admin/export/pdf')).status, 401);

        // Membro comum é bloqueado no login admin
        const memberLogin = await fetch(base + '/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'membro', password: 'SenhaMem123' })
        });
        assert.equal(memberLogin.status, 403);

        // Login Secretário
        const secLogin = await fetch(base + '/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'sec', password: 'SenhaSec123' })
        });
        assert.equal(secLogin.status, 200);
        const secToken = (await secLogin.json()).token;

        // Secretário pode ver pedidos mas não pode excluir
        assert.equal((await fetch(base + '/api/admin/orders', { headers: { Authorization: `Bearer ${secToken}` } })).status, 200);
        assert.equal((await fetch(base + '/api/admin/orders/1', { method: 'DELETE', headers: { Authorization: `Bearer ${secToken}` } })).status, 403);

        // Login Admin
        const adminLogin = await fetch(base + '/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'SenhaAdmin123' })
        });
        assert.equal(adminLogin.status, 200);
        const adminToken = (await adminLogin.json()).token;
        const authHeader = { Authorization: `Bearer ${adminToken}` };

        // Listagem completa
        const allRes = await fetch(base + '/api/admin/orders', { headers: authHeader });
        const allData = await allRes.json();
        assert.equal(allData.summary.totalOrders, 2);
        assert.equal(allData.summary.totalPieces, 3);
        assert.equal(allData.summary.totalAmount, 195);

        // Filtro por tamanho N8
        const filteredRes = await fetch(base + '/api/admin/orders?category=infantil&size=N8', { headers: authHeader });
        const filteredData = await filteredRes.json();
        assert.equal(filteredData.orders.length, 1);
        assert.equal(filteredData.orders[0].pathfinderName, 'Davi Oliveira');
        assert.equal(filteredData.summary.totalPieces, 2);
        assert.equal(filteredData.summary.totalAmount, 130);

        // Filtro por maior de idade
        const adultRes = await fetch(base + '/api/admin/orders?ageGroup=adult', { headers: authHeader });
        const adultData = await adultRes.json();
        assert.equal(adultData.orders.length, 1);
        assert.equal(adultData.orders[0].pathfinderName, 'Carlos Henrique');

        // Exportação Excel (.xlsx real com 2 abas)
        const excelRes = await fetch(base + '/api/admin/export/excel', { headers: authHeader });
        assert.equal(excelRes.status, 200);
        const excelBuf = Buffer.from(await excelRes.arrayBuffer());
        const workbook = xlsx.read(excelBuf, { type: 'buffer' });
        assert.deepEqual(workbook.SheetNames, ['Pedidos Detalhados', 'Resumo Fabrica']);
        const detailedSheet = xlsx.utils.sheet_to_json(workbook.Sheets['Pedidos Detalhados']);
        assert.equal(detailedSheet.length, 2);

        // Exportação PDF (completo e fábrica)
        for (const mode of ['complete', 'factory']) {
            const pdfRes = await fetch(`${base}/api/admin/export/pdf?mode=${mode}`, { headers: authHeader });
            assert.equal(pdfRes.status, 200, mode);
            assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/);
            const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
            assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
            assert.ok(pdfBuf.length > 1000);
        }

        // Admin exclui pedido
        const delRes = await fetch(base + '/api/admin/orders/1', { method: 'DELETE', headers: authHeader });
        assert.equal(delRes.status, 200);
        assert.equal(stored.length, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
        db.query = originalQuery;
    }
});

// ---- PDF & Excel report layout, pagination, and factory letterhead tests ----

const CP1252_EXTRA = {
    0x80: '\u20AC', 0x82: '\u201A', 0x83: '\u0192', 0x84: '\u201E',
    0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02C6',
    0x89: '\u2030', 0x8A: '\u0160', 0x8B: '\u2039', 0x8C: '\u0152',
    0x8E: '\u017D', 0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201C',
    0x94: '\u201D', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
    0x98: '\u02DC', 0x99: '\u2122', 0x9A: '\u0161', 0x9B: '\u203A',
    0x9C: '\u0153', 0x9E: '\u017E', 0x9F: '\u0178'
};

const decodeWinAnsi = (buf) => {
    let out = '';
    for (const byte of buf) {
        out += CP1252_EXTRA[byte] || String.fromCharCode(byte);
    }
    return out;
};

const decodePdfHex = (hex) => {
    const clean = hex.replace(/\s+/g, '');
    const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
    return decodeWinAnsi(Buffer.from(padded, 'hex'));
};

const extractPdfStreamText = (streamText) => {
    const lines = [];
    const btRegex = /BT([\s\S]*?)ET/g;
    let btMatch;
    while ((btMatch = btRegex.exec(streamText)) !== null) {
        const block = btMatch[1];
        let text = '';
        const opRegex = /\[([^\]]*)\]\s*TJ|<([0-9a-fA-F\s]+)>\s*Tj|\(([^)]*)\)\s*Tj/g;
        let opMatch;
        while ((opMatch = opRegex.exec(block)) !== null) {
            if (opMatch[1] !== undefined) {
                const tokenRegex = /<([0-9a-fA-F\s]+)>|\(([^)]*)\)/g;
                let tokenMatch;
                while ((tokenMatch = tokenRegex.exec(opMatch[1])) !== null) {
                    if (tokenMatch[1] !== undefined) text += decodePdfHex(tokenMatch[1]);
                    else if (tokenMatch[2] !== undefined) text += tokenMatch[2];
                }
            } else if (opMatch[2] !== undefined) {
                text += decodePdfHex(opMatch[2]);
            } else if (opMatch[3] !== undefined) {
                text += opMatch[3];
            }
        }
        if (text.trim()) lines.push(text);
    }
    return lines;
};

const inspectPdfBuffer = (pdfBuf) => {
    const raw = pdfBuf.toString('latin1');
    const objects = new Map();
    const objRegex = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
    let match;
    while ((match = objRegex.exec(raw)) !== null) {
        objects.set(Number(match[1]), match[2]);
    }

    const pages = [];
    for (const [id, body] of objects.entries()) {
        if (!/\/Type\s*\/Page\b(?!s)/.test(body)) continue;
        const mediaBoxMatch = body.match(/\/MediaBox\s*\[([^\]]+)\]/);
        const contentsMatch = body.match(/\/Contents\s+(\d+)\s+0\s+R/);
        let lines = [];
        if (contentsMatch) {
            const contentBody = objects.get(Number(contentsMatch[1])) || '';
            const streamStart = contentBody.indexOf('stream\n');
            const streamEnd = contentBody.lastIndexOf('\nendstream');
            if (streamStart !== -1 && streamEnd !== -1) {
                const rawStream = Buffer.from(contentBody.slice(streamStart + 7, streamEnd), 'latin1');
                const decompressed = contentBody.includes('/FlateDecode')
                    ? zlib.inflateSync(rawStream).toString('latin1')
                    : rawStream.toString('latin1');
                lines = extractPdfStreamText(decompressed);
            }
        }
        const mediaBoxStr = mediaBoxMatch ? mediaBoxMatch[1].trim() : '';
        const mediaBoxNums = mediaBoxStr ? mediaBoxStr.split(/\s+/).map(Number) : [];
        pages.push({
            objId: id,
            mediaBox: mediaBoxStr,
            width: mediaBoxNums[2] || 0,
            height: mediaBoxNums[3] || 0,
            lines,
            text: lines.join('\n')
        });
    }

    return {
        pageCount: pages.length,
        pages,
        fullText: pages.map(p => p.text).join('\n')
    };
};

const makeSampleTwoOrders = () => ([
    {
        id: 1,
        pathfinder_name: 'Davi Oliveira',
        is_adult: false,
        responsible_name: 'Ana Paula Oliveira',
        phone: '(11) 91234-5678',
        items: [{ category: 'infantil', size: 'N8', quantity: 2 }],
        created_at: '2026-04-10T14:00:00.000Z'
    },
    {
        id: 2,
        pathfinder_name: 'Carlos Henrique',
        is_adult: true,
        responsible_name: null,
        phone: '(11) 98888-7777',
        items: [{ category: 'adulto', size: 'G', quantity: 1 }],
        created_at: '2026-04-11T15:30:00.000Z'
    }
]);

test('PDF reports use A4 landscape MediaBox and produce zero blank trailing pages', async () => {
    const { filterAndSummarizeOrders, buildPdfBuffer } = require('../lib/adminReports');

    // 1) 2-order report: exactly 1 page in both factory and complete modes
    const twoReport = filterAndSummarizeOrders(makeSampleTwoOrders(), {});
    for (const mode of ['factory', 'complete']) {
        const pdfBuf = await buildPdfBuffer(twoReport, mode);
        const parsed = inspectPdfBuffer(pdfBuf);
        assert.equal(parsed.pageCount, 1, `2-order ${mode} PDF must have exactly 1 page`);
        assert.equal(parsed.pages[0].mediaBox, '0 0 841.89 595.28', `${mode} MediaBox must be A4 landscape`);
        assert.ok(parsed.pages[0].width > parsed.pages[0].height, `${mode} width must exceed height`);
        assert.ok(parsed.pages[0].text.includes('Página 1 de 1'), `${mode} footer must say Página 1 de 1`);
    }

    // 2) 16-size (all Infantil + Adulto) factory report: minimal pages, all non-empty, accurate footer
    const allSizeItems = [];
    for (const cat of Object.values(UNIFORM_CATEGORIES)) {
        for (const spec of cat.sizes) {
            allSizeItems.push({ category: cat.key, size: spec.size, quantity: 2 });
        }
    }
    assert.equal(allSizeItems.length, 16);

    const sixteenOrder = [{
        id: 1,
        pathfinder_name: 'Pedido Geral Clube',
        is_adult: true,
        phone: '(11) 99999-0000',
        items: allSizeItems,
        created_at: '2026-04-10T14:00:00.000Z'
    }];

    for (const filters of [{}, { search: 'Pedido Geral', dateFrom: '2026-01-01', dateTo: '2026-12-31' }]) {
        const sixteenReport = filterAndSummarizeOrders(sixteenOrder, filters);
        const factory16Buf = await buildPdfBuffer(sixteenReport, 'factory');
        const parsed16 = inspectPdfBuffer(factory16Buf);

        assert.ok(parsed16.pageCount >= 1 && parsed16.pageCount <= 2, `16-size factory PDF expected 1-2 pages, got ${parsed16.pageCount}`);
        assert.ok(parsed16.fullText.includes('TOTAL GERAL'));
        assert.ok(parsed16.fullText.includes('32 camisa(s)'));
        parsed16.pages.forEach((page, idx) => {
            assert.equal(page.mediaBox, '0 0 841.89 595.28');
            const nonFooterLines = page.lines.filter(l => !l.includes('Página '));
            assert.ok(nonFooterLines.length > 0, `16-size factory page ${idx + 1} must contain actual content`);
            assert.ok(
                page.text.includes(`Página ${idx + 1} de ${parsed16.pageCount}`),
                `16-size factory page ${idx + 1} must have accurate footer`
            );
        });
    }

    // 3) 25-order complete report: paginates cleanly across multiple pages with NO blank trailing page
    const orders25 = Array.from({ length: 25 }, (_, i) => ({
        id: i + 1,
        pathfinder_name: `Desbravador Teste ${i + 1}`,
        is_adult: i % 2 === 0,
        responsible_name: i % 2 === 0 ? null : `Responsavel Teste ${i + 1}`,
        phone: `(11) 99999-${String(1000 + i)}`,
        items: [
            { category: i % 2 === 0 ? 'adulto' : 'infantil', size: i % 2 === 0 ? 'M' : 'N10', quantity: 1 + (i % 3) }
        ],
        created_at: '2026-04-10T14:00:00.000Z'
    }));
    const report25 = filterAndSummarizeOrders(orders25, {});
    const complete25Buf = await buildPdfBuffer(report25, 'complete');
    const parsed25 = inspectPdfBuffer(complete25Buf);

    assert.ok(parsed25.pageCount > 1, '25-order complete PDF must span multiple pages');
    parsed25.pages.forEach((page, idx) => {
        assert.equal(page.mediaBox, '0 0 841.89 595.28');
        assert.ok(page.width > page.height);
        const nonFooterLines = page.lines.filter(l => !l.includes('Página '));
        assert.ok(nonFooterLines.length >= 6, `25-order page ${idx + 1} must contain real content (no blank page)`);
        assert.ok(
            page.text.includes(`Página ${idx + 1} de ${parsed25.pageCount}`),
            `25-order page ${idx + 1} footer must match total page count ${parsed25.pageCount}`
        );
    });
    assert.ok(parsed25.fullText.includes('#UNI-0001'));
    assert.ok(parsed25.fullText.includes('#UNI-0025'));
});

test('factory PDF uses clean club letterhead without form response count and complete PDF includes full order details', async () => {
    const { filterAndSummarizeOrders, buildPdfBuffer, formatBRL } = require('../lib/adminReports');
    const { getKpisForMode } = require('../lib/factoryHeader');

    const report = filterAndSummarizeOrders(makeSampleTwoOrders(), {});

    // Verify getKpisForMode for factory mode
    const distinctiveSummary = {
        totalOrders: 17,
        totalPieces: 32,
        infantilPieces: 16,
        adultoPieces: 16,
        totalAmount: 2080
    };
    const factoryKpis = getKpisForMode(distinctiveSummary, 'factory', formatBRL);
    assert.equal(factoryKpis.length, 3);
    assert.ok(factoryKpis.every(k => !k.label.includes('RESPOSTAS') && k.value !== '17'));
    assert.deepEqual(factoryKpis.map(k => k.label), ['TOTAL DE CAMISAS', 'INFANTIL / ADULTO', 'VALOR TOTAL']);

    const completeKpis = getKpisForMode(distinctiveSummary, 'complete', formatBRL);
    assert.equal(completeKpis.length, 4);
    assert.equal(completeKpis[0].label, 'RESPOSTAS');
    assert.equal(completeKpis[0].value, '17');

    // Inspect factory PDF decompressed text
    const factoryParsed = inspectPdfBuffer(await buildPdfBuffer(report, 'factory'));
    assert.ok(factoryParsed.fullText.includes('Tribo de Davi'));
    assert.ok(factoryParsed.fullText.includes('Pedido de Uniformes'));
    assert.ok(!factoryParsed.fullText.includes('Fábrica'), 'factory PDF must not include the word Fábrica');
    assert.ok(factoryParsed.fullText.includes('TOTAL DE CAMISAS'));
    assert.ok(!factoryParsed.fullText.includes('RESPOSTAS'), 'factory PDF must not include RESPOSTAS');
    assert.ok(!factoryParsed.fullText.includes('Relatório Consolidado'), 'factory PDF must not include Relatório Consolidado');
    assert.ok(!factoryParsed.fullText.includes('Gerado em'), 'factory PDF must not include Gerado em');
    assert.ok(!factoryParsed.fullText.includes('Painel de Uniformes'), 'factory PDF must not include Painel de Uniformes');

    // Inspect complete PDF decompressed text
    const completeParsed = inspectPdfBuffer(await buildPdfBuffer(report, 'complete'));
    assert.ok(completeParsed.fullText.includes('Tribo de Davi'));
    assert.ok(completeParsed.fullText.includes('Relatório Completo de Pedidos de Uniformes'));
    assert.ok(completeParsed.fullText.includes('RESPOSTAS'));
    assert.ok(completeParsed.fullText.includes('#UNI-0001'));
    assert.ok(completeParsed.fullText.includes('#UNI-0002'));
    assert.ok(completeParsed.fullText.includes('Davi Oliveira'));
    assert.ok(completeParsed.fullText.includes('Ana Paula Oliveira'));
    assert.ok(completeParsed.fullText.includes('Carlos Henrique'));
    assert.ok(completeParsed.fullText.includes('Maior de idade'));
});

test('Excel export applies landscape A4 page setup to both worksheets', () => {
    const { filterAndSummarizeOrders, buildExcelBuffer } = require('../lib/adminReports');
    const { applyExcelLandscapeSetup } = require('../lib/reportLayout');

    // Unit check on applyExcelLandscapeSetup
    const sampleSheet = {};
    applyExcelLandscapeSetup(sampleSheet);
    assert.equal(sampleSheet['!pageSetup'].orientation, 'landscape');
    assert.equal(sampleSheet['!pageSetup'].paperSize, 9);
    assert.equal(sampleSheet['!pageSetup'].fitToWidth, 1);
    assert.equal(sampleSheet['!pageSetup'].fitToHeight, 0);
    assert.deepEqual(sampleSheet['!margins'], {
        left: 0.4,
        right: 0.4,
        top: 0.5,
        bottom: 0.5,
        header: 0.3,
        footer: 0.3
    });

    // End-to-end check on generated .xlsx buffer (both worksheets in the zip archive)
    const report = filterAndSummarizeOrders(makeSampleTwoOrders(), {});
    const excelBuf = buildExcelBuffer(report);
    const workbook = xlsx.read(excelBuf, { type: 'buffer' });
    assert.deepEqual(workbook.SheetNames, ['Pedidos Detalhados', 'Resumo Fabrica']);
    for (const sheetName of workbook.SheetNames) {
        assert.equal(workbook.Sheets[sheetName]['!margins'].left, 0.4);
        assert.equal(workbook.Sheets[sheetName]['!margins'].right, 0.4);
    }

    const cfb = xlsx.CFB.read(excelBuf, { type: 'buffer' });
    const sheetXmls = [];
    for (let i = 0; i < cfb.FullPaths.length; i++) {
        if (/xl\/worksheets\/sheet\d+\.xml$/i.test(cfb.FullPaths[i])) {
            sheetXmls.push({
                path: cfb.FullPaths[i],
                xml: Buffer.from(cfb.FileIndex[i].content).toString('utf8')
            });
        }
    }
    assert.equal(sheetXmls.length, 2, 'Excel workbook must contain 2 worksheet XML entries');
    for (const sheet of sheetXmls) {
        assert.ok(
            sheet.xml.includes('<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'),
            `${sheet.path} must declare A4 landscape pageSetup`
        );
        assert.ok(
            sheet.xml.includes('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'),
            `${sheet.path} must enable fitToPage`
        );
    }
});

test('order window is open by default and closes at exact ORDERS_CLOSE_AT Brasilia time when configured', async () => {
    const {
        DEFAULT_CLOSE_AT,
        ORDERS_CLOSED_MESSAGE,
        getCloseAt,
        isOrderWindowOpen,
        getOrderWindowStatus
    } = require('../lib/orderWindow');
    const ordersFn = require('../netlify/functions/uniform-orders');
    const statusFn = require('../netlify/functions/order-status');
    const { app } = require('../server');

    const prevEnv = process.env.ORDERS_CLOSE_AT;
    try {
        // 1) Default behavior: open for new orders (no automatic cutoff)
        delete process.env.ORDERS_CLOSE_AT;
        assert.equal(DEFAULT_CLOSE_AT, null);
        assert.equal(getCloseAt(), null);
        assert.equal(isOrderWindowOpen(new Date('2026-12-27T17:30:00-03:00')), true);
        const openSnapshot = getOrderWindowStatus(new Date('2026-12-27T17:30:00-03:00'));
        assert.equal(openSnapshot.open, true);
        assert.equal(openSnapshot.closesAt, null);
        assert.equal(openSnapshot.message, '');

        // 2) Configured Brasilia cutoff (09:00 BRT = 12:00 UTC)
        process.env.ORDERS_CLOSE_AT = '2026-12-17T09:00:00-03:00';
        assert.equal(getCloseAt().toISOString(), '2026-12-17T12:00:00.000Z');
        assert.equal(isOrderWindowOpen(new Date('2026-12-17T08:59:59.999-03:00')), true);
        assert.equal(isOrderWindowOpen(new Date('2026-12-17T09:00:00.000-03:00')), false);
        assert.equal(isOrderWindowOpen(new Date('2026-12-17T12:00:00.000Z')), false);

        const closedSnapshot = getOrderWindowStatus(new Date('2026-12-17T09:00:00.000-03:00'));
        assert.equal(closedSnapshot.open, false);
        assert.equal(closedSnapshot.message, ORDERS_CLOSED_MESSAGE);

        // 2) Simulate post-cutoff window and verify both Express and Netlify block new orders with 403
        process.env.ORDERS_CLOSE_AT = '2020-01-01T09:00:00-03:00';

        const fnStatus = await statusFn.handler();
        assert.equal(fnStatus.statusCode, 200);
        assert.equal(JSON.parse(fnStatus.body).open, false);

        const fnBlocked = await ordersFn.handler({
            httpMethod: 'POST',
            headers: {},
            body: JSON.stringify({
                pathfinderName: 'Teste Bloqueio',
                isAdult: true,
                phone: '(11) 98888-7777',
                confirmedMeasurements: true,
                items: [{ category: 'adulto', size: 'M', quantity: 1 }]
            })
        });
        assert.equal(fnBlocked.statusCode, 403);
        assert.equal(JSON.parse(fnBlocked.body).ordersClosed, true);

        const server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        const base = 'http://127.0.0.1:' + server.address().port;

        try {
            const stRes = await fetch(base + '/api/public/order-status');
            assert.equal(stRes.status, 200);
            const stBody = await stRes.json();
            assert.equal(stBody.open, false);
            assert.equal(stBody.message, ORDERS_CLOSED_MESSAGE);

            const postRes = await fetch(base + '/api/public/uniform-orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    pathfinderName: 'Teste Bloqueio',
                    isAdult: true,
                    phone: '(11) 98888-7777',
                    confirmedMeasurements: true,
                    items: [{ category: 'adulto', size: 'M', quantity: 1 }]
                })
            });
            assert.equal(postRes.status, 403);
            const postBody = await postRes.json();
            assert.equal(postBody.ordersClosed, true);

            const lpHtml = await (await fetch(base + '/')).text();
            assert.match(lpHtml, /id="orders-closed-modal"/);
            assert.match(lpHtml, /id="orders-closed-banner"/);
            assert.match(lpHtml, /Pedidos Encerrados/);
        } finally {
            await new Promise(resolve => server.close(resolve));
        }
    } finally {
        process.env.ORDERS_CLOSE_AT = prevEnv;
    }
});
