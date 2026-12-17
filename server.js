require('dotenv').config();
const express = require('express');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const db = require('./database');
const {
    HttpError,
    UNIFORM_UNIT_PRICE,
    UNIFORM_CATEGORIES,
    validateUniformLpOrder,
    formatOrderProtocol
} = require('./lib/uniformCatalog');
const {
    signAdminToken,
    authenticateAdminCredentials,
    requireAdminAuth
} = require('./lib/adminAuth');
const {
    filterAndSummarizeOrders,
    buildExcelBuffer,
    buildPdfBuffer
} = require('./lib/adminReports');
const { isOrderWindowOpen, getOrderWindowStatus, ORDERS_CLOSED_MESSAGE } = require('./lib/orderWindow');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', process.env.TRUST_PROXY ? process.env.TRUST_PROXY.split(',').map(s => s.trim()) : false);
app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
});

app.use(express.json({ limit: '50kb' }));
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, { index: 'index.html' }));

const rateLimit = (scope, limit, seconds) => async (req, res, next) => {
    try {
        const key = crypto.createHash('sha256').update(`${scope}|${req.ip}`).digest('hex');
        const result = await db.query(
            `INSERT INTO request_limits (key, count, expires_at)
             VALUES ($1, 1, NOW() + $2 * INTERVAL '1 second')
             ON CONFLICT (key) DO UPDATE SET
                 count = CASE WHEN request_limits.expires_at <= NOW() THEN 1 ELSE request_limits.count + 1 END,
                 expires_at = CASE WHEN request_limits.expires_at <= NOW() THEN NOW() + $2 * INTERVAL '1 second' ELSE request_limits.expires_at END
             RETURNING count`,
            [key, seconds]
        );
        if (result.rows[0].count > limit) {
            res.set('Retry-After', String(seconds));
            return res.status(429).json({ error: 'Muitas tentativas. Aguarde antes de tentar novamente.' });
        }
        next();
    } catch (err) {
        next(err);
    }
};

// Rotas públicas da Landing Page
for (const routePath of ['/', '/pedido-uniforme', '/pedido-uniformes', '/uniforme']) {
    app.get(routePath, (req, res) => {
        res.sendFile('index.html', { root: publicDir });
    });
}

// Rota do Painel Administrativo
for (const adminRoute of ['/admin', '/admin/']) {
    app.get(adminRoute, (req, res) => {
        res.sendFile('admin.html', { root: publicDir });
    });
}

app.get('/api/health', (req, res) => {
    res.json({ ok: true, supportsAdultOrder: true, supportsAdminPanel: true });
});

app.get('/api/public/order-status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(getOrderWindowStatus());
});

app.get('/api/public/uniform-sizes', (req, res) => {
    res.json({ unitPrice: UNIFORM_UNIT_PRICE, categories: UNIFORM_CATEGORIES });
});

const requireOpenOrderWindow = (req, res, next) => {
    if (!isOrderWindowOpen()) {
        return res.status(403).json({ error: ORDERS_CLOSED_MESSAGE, ordersClosed: true });
    }
    next();
};

app.post('/api/public/uniform-orders', requireOpenOrderWindow, rateLimit('uniform_lp_order', 10, 900), async (req, res, next) => {
    try {
        const order = validateUniformLpOrder(req.body);

        const result = await db.query(
            `INSERT INTO uniform_lp_orders
                (pathfinder_name, is_adult, responsible_name, phone, items, total_quantity, unit_price, total_amount, confirmed_measurements)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
             RETURNING id, pathfinder_name, is_adult, responsible_name, phone, items, total_quantity, unit_price, total_amount, created_at`,
            [
                order.pathfinderName,
                order.isAdult,
                order.responsibleName,
                order.phone,
                JSON.stringify(order.items),
                order.totalQuantity,
                order.unitPrice,
                order.totalAmount,
                order.confirmedMeasurements
            ]
        );

        const saved = result.rows[0];
        const protocol = formatOrderProtocol(saved.id);
        const savedItems = Array.isArray(saved.items) ? saved.items : JSON.parse(saved.items);

        res.status(201).json({
            success: true,
            message: 'Pedido de uniforme registrado com sucesso!',
            order: {
                id: saved.id,
                protocol,
                pathfinderName: saved.pathfinder_name,
                isAdult: !!saved.is_adult,
                responsibleName: saved.responsible_name,
                phone: saved.phone,
                items: savedItems,
                totalQuantity: Number(saved.total_quantity),
                unitPrice: Number(saved.unit_price ?? order.unitPrice),
                totalAmount: Number(saved.total_amount ?? order.totalAmount),
                createdAt: saved.created_at
            }
        });
    } catch (err) {
        next(err);
    }
});

// =========================================================
// API DO PAINEL ADMINISTRATIVO (/admin)
// =========================================================
const fetchAllOrderRows = async () => {
    const result = await db.query(
        `SELECT id, pathfinder_name, is_adult, responsible_name, phone, items, total_quantity, unit_price, total_amount, confirmed_measurements, created_at
         FROM uniform_lp_orders
         ORDER BY created_at DESC, id DESC`
    );
    return result.rows;
};

app.post('/api/admin/login', rateLimit('uniform_lp_admin_login', 12, 900), async (req, res, next) => {
    try {
        const { username, password } = req.body || {};
        const admin = await authenticateAdminCredentials(db, { username, password });
        const token = signAdminToken({
            id: admin.id || null,
            username: admin.username,
            role: admin.role
        });
        res.json({
            success: true,
            token,
            user: {
                username: admin.username,
                role: admin.role
            }
        });
    } catch (err) {
        next(err);
    }
});

app.get('/api/admin/me', requireAdminAuth, (req, res) => {
    res.json({
        user: {
            username: req.admin.username,
            role: req.admin.role
        }
    });
});

app.get('/api/admin/orders', requireAdminAuth, async (req, res, next) => {
    try {
        const rows = await fetchAllOrderRows();
        const report = filterAndSummarizeOrders(rows, req.query || {});
        res.set('Cache-Control', 'private, no-store');
        res.json(report);
    } catch (err) {
        next(err);
    }
});

app.delete('/api/admin/orders/:id', requireAdminAuth, async (req, res, next) => {
    try {
        if (req.admin.role !== 'admin') {
            throw new HttpError(403, 'Apenas administradores podem excluir pedidos.');
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) {
            throw new HttpError(400, 'Identificador inválido.');
        }
        const result = await db.query(
            'DELETE FROM uniform_lp_orders WHERE id = $1 RETURNING id',
            [id]
        );
        if (result.rowCount === 0) {
            throw new HttpError(404, 'Pedido não encontrado.');
        }
        res.json({ success: true, id: result.rows[0].id });
    } catch (err) {
        next(err);
    }
});

app.get('/api/admin/export/excel', requireAdminAuth, async (req, res, next) => {
    try {
        const rows = await fetchAllOrderRows();
        const report = filterAndSummarizeOrders(rows, req.query || {});
        const buffer = buildExcelBuffer(report);
        const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
        res.set({
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="pedidos-uniformes-${dateStamp}.xlsx"`,
            'Cache-Control': 'private, no-store'
        });
        res.send(buffer);
    } catch (err) {
        next(err);
    }
});

app.get('/api/admin/export/pdf', requireAdminAuth, async (req, res, next) => {
    try {
        const mode = req.query?.mode === 'factory' ? 'factory' : 'complete';
        const rows = await fetchAllOrderRows();
        const report = filterAndSummarizeOrders(rows, req.query || {});
        const buffer = await buildPdfBuffer(report, mode);
        const dateStamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
        const suffix = mode === 'factory' ? 'resumo-fabrica' : 'completo';
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="pedidos-uniformes-${suffix}-${dateStamp}.pdf"`,
            'Cache-Control': 'private, no-store'
        });
        res.send(buffer);
    } catch (err) {
        next(err);
    }
});

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || 500;
    console.error('[API]', req.method, req.path, err.message);
    res.status(status).json({
        error: status === 500 ? 'Erro interno. Tente novamente mais tarde.' : err.message
    });
});

async function initDB() {
    const sqlPath = path.join(__dirname, 'migrations', '001_uniform_lp_orders.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    await db.query(sql);
}

async function start() {
    if (!process.env.DATABASE_URL) {
        throw new Error('Configure a variável DATABASE_URL no ambiente para conectar ao PostgreSQL.');
    }
    await initDB();
    setInterval(() => {
        db.query('DELETE FROM request_limits WHERE expires_at < NOW()').catch(console.error);
    }, 3600000).unref();
    return app.listen(PORT, () => console.log(`[LP-UNIFORMES] Servidor pronto na porta ${PORT}`));
}

if (require.main === module || process.env.NODE_ENV === 'production') {
    start().catch(err => {
        console.error('[STARTUP]', err.message);
        process.exitCode = 1;
        db.pool.end();
    });
}

module.exports = { app, start, initDB };
