const crypto = require('node:crypto');
const db = require('../../database');
const { ensureSchema } = require('../../lib/dbSchema');
const {
    validateUniformLpOrder,
    formatOrderProtocol
} = require('../../lib/uniformCatalog');
const { isOrderWindowOpen, ORDERS_CLOSED_MESSAGE } = require('../../lib/orderWindow');

const JSON_HEADERS = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
};

const jsonResponse = (statusCode, payload, extraHeaders = {}) => ({
    statusCode,
    headers: { ...JSON_HEADERS, ...extraHeaders },
    body: JSON.stringify(payload)
});

exports.handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers: JSON_HEADERS, body: '' };
    }
    if (event.httpMethod !== 'POST') {
        return jsonResponse(405, { error: 'Método não permitido.' });
    }

    if (!isOrderWindowOpen()) {
        return jsonResponse(403, { error: ORDERS_CLOSED_MESSAGE, ordersClosed: true });
    }

    if (!process.env.DATABASE_URL) {
        return jsonResponse(500, { error: 'Banco de dados não configurado no servidor (DATABASE_URL ausente).' });
    }

    let body;
    try {
        body = event.body ? JSON.parse(event.body) : {};
    } catch {
        return jsonResponse(400, { error: 'JSON inválido na requisição.' });
    }

    try {
        const order = validateUniformLpOrder(body);
        await ensureSchema(db);

        // Rate limit por IP (10 envios a cada 15 minutos)
        const headers = event.headers || {};
        const clientIp = headers['x-nf-client-connection-ip']
            || (headers['x-forwarded-for'] || '').split(',')[0].trim()
            || 'unknown';
        const limitKey = crypto.createHash('sha256').update(`uniform_lp_order|${clientIp}`).digest('hex');

        const limitRes = await db.query(
            `INSERT INTO request_limits (key, count, expires_at)
             VALUES ($1, 1, NOW() + $2 * INTERVAL '1 second')
             ON CONFLICT (key) DO UPDATE SET
                 count = CASE WHEN request_limits.expires_at <= NOW() THEN 1 ELSE request_limits.count + 1 END,
                 expires_at = CASE WHEN request_limits.expires_at <= NOW() THEN NOW() + $2 * INTERVAL '1 second' ELSE request_limits.expires_at END
             RETURNING count`,
            [limitKey, 900]
        );

        if (limitRes.rows[0] && limitRes.rows[0].count > 10) {
            return jsonResponse(429, { error: 'Muitas tentativas. Aguarde antes de tentar novamente.' }, { 'Retry-After': '900' });
        }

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

        return jsonResponse(201, {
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
        const status = err.status || 500;
        console.error('[NETLIFY-UNIFORM-ORDERS]', err.message);
        return jsonResponse(status, {
            error: status === 500 ? 'Erro interno ao salvar pedido. Tente novamente mais tarde.' : err.message
        });
    }
};
