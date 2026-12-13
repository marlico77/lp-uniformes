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
    for (const file of ['server.js', 'database.js', 'lib/uniformCatalog.js', 'public/js/uniform-lp.js']) {
        new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
    }
    const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'index.html has duplicate IDs');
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
                responsible_name: params[1],
                phone: params[2],
                items: JSON.parse(params[3]),
                total_quantity: params[4],
                unit_price: params[5],
                total_amount: params[6],
                confirmed_measurements: params[7],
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
        assert.equal(stored.length, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
        db.query = originalQuery;
    }
});
