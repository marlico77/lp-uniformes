const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const bcrypt = require('bcryptjs');
const xlsx = require('xlsx');

process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.ADMIN_TOKEN_SECRET = 'test-admin-token-secret-1234567890';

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
        'netlify/functions/uniform-orders.js',
        'netlify/functions/uniform-sizes.js',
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
