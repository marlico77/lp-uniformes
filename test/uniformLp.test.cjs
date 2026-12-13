const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';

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
        'netlify/functions/uniform-orders.js',
        'netlify/functions/uniform-sizes.js',
        'netlify/functions/health.js',
        'public/js/uniform-lp.js'
    ]) {
        new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
    }
    const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'index.html has duplicate IDs');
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

test('HTTP routes serve standalone LP at root and persist orders', async () => {
    const db = require('../database');
    const originalQuery = db.query;
    const stored = [];
    let nextId = 1;

    db.query = async (sql, params = []) => {
        if (sql.includes('INSERT INTO request_limits')) return { rows: [{ count: 1 }], rowCount: 1 };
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
            stored.push(row);
            return { rows: [row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
    };

    const { app } = require('../server');
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;

    try {
        for (const route of ['/', '/pedido-uniforme', '/uniform-lp.css', '/js/uniform-lp.js', '/logo.png', '/api/health']) {
            const res = await fetch(base + route);
            assert.equal(res.status, 200, route);
        }

        const createRes = await fetch(base + '/api/public/uniform-orders', {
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
        assert.equal(createRes.status, 201);
        const data = await createRes.json();
        assert.equal(data.order.protocol, 'UNI-0001');
        assert.equal(data.order.totalAmount, 130);
        const adultCreateRes = await fetch(base + '/api/public/uniform-orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                pathfinderName: 'Carlos Henrique',
                isAdult: true,
                phone: '(11) 91234-5678',
                confirmedMeasurements: true,
                items: [{ category: 'adulto', size: 'G', quantity: 1 }]
            })
        });
        assert.equal(adultCreateRes.status, 201);
        const adultData = await adultCreateRes.json();
        assert.equal(adultData.order.isAdult, true);
        assert.equal(adultData.order.responsibleName, 'Maior de idade');
        assert.equal(adultData.order.totalAmount, 65);
        assert.equal(stored.length, 2);
    } finally {
        await new Promise(resolve => server.close(resolve));
        db.query = originalQuery;
    }
});
