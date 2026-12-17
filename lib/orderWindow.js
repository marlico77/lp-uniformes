// Janela de recebimento de pedidos de uniformes.
// Encerramento padrão: 17/12/2026 às 09:00 (horário de Brasília, UTC-03:00).
// Pode ser sobrescrito pela variável de ambiente ORDERS_CLOSE_AT (ISO 8601 com fuso).
const DEFAULT_CLOSE_AT = '2026-12-17T09:00:00-03:00';

const ORDERS_CLOSED_MESSAGE = 'Os pedidos de uniformes foram encerrados em 17/12/2026 às 09h00 (horário de Brasília). Não estamos mais aceitando novos pedidos.';

const getCloseAt = () => {
    const raw = String(process.env.ORDERS_CLOSE_AT || '').trim();
    const parsed = raw ? new Date(raw) : null;
    if (parsed && !Number.isNaN(parsed.getTime())) return parsed;
    return new Date(DEFAULT_CLOSE_AT);
};

const isOrderWindowOpen = (now = new Date()) => now.getTime() < getCloseAt().getTime();

const getOrderWindowStatus = (now = new Date()) => {
    const closeAt = getCloseAt();
    const open = now.getTime() < closeAt.getTime();
    return {
        open,
        closesAt: closeAt.toISOString(),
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
