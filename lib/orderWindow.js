// Janela de recebimento de pedidos de uniformes.
// Por padrão os pedidos ficam liberados (DEFAULT_CLOSE_AT = null).
// Para agendar um encerramento automático, defina ORDERS_CLOSE_AT (ISO 8601 com fuso, ex.: 2026-12-30T09:00:00-03:00).
const DEFAULT_CLOSE_AT = null;

const ORDERS_CLOSED_MESSAGE = 'Pedidos de uniformes foram encerrados.';

const getCloseAt = () => {
    const raw = String(process.env.ORDERS_CLOSE_AT || '').trim();
    if (raw) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    if (!DEFAULT_CLOSE_AT) return null;
    const fallback = new Date(DEFAULT_CLOSE_AT);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
};

const isOrderWindowOpen = (now = new Date()) => {
    const closeAt = getCloseAt();
    if (!closeAt) return true;
    return now.getTime() < closeAt.getTime();
};

const getOrderWindowStatus = (now = new Date()) => {
    const closeAt = getCloseAt();
    const open = !closeAt || now.getTime() < closeAt.getTime();
    return {
        open,
        closesAt: closeAt ? closeAt.toISOString() : null,
        serverTime: now.toISOString(),
        message: open ? '' : ORDERS_CLOSED_MESSAGE
    };
};

module.exports = {
    DEFAULT_CLOSE_AT,
    ORDERS_CLOSED_MESSAGE,
    getCloseAt,
    isOrderWindowOpen,
    getOrderWindowStatus
};
