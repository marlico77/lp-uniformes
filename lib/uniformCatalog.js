class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const UNIFORM_UNIT_PRICE = 65;

const UNIFORM_CATEGORIES = Object.freeze({
    infantil: Object.freeze({
        key: 'infantil',
        label: 'Camiseta Infantil',
        shortLabel: 'Infantil',
        sizes: Object.freeze([
            Object.freeze({ size: 'N2', widthCm: 30, lengthCm: 36 }),
            Object.freeze({ size: 'N4', widthCm: 32, lengthCm: 40 }),
            Object.freeze({ size: 'N6', widthCm: 34, lengthCm: 44 }),
            Object.freeze({ size: 'N8', widthCm: 36, lengthCm: 46 }),
            Object.freeze({ size: 'N10', widthCm: 38, lengthCm: 50 }),
            Object.freeze({ size: 'N12', widthCm: 40, lengthCm: 54 }),
            Object.freeze({ size: 'N14', widthCm: 42, lengthCm: 56 }),
            Object.freeze({ size: 'N16', widthCm: 46, lengthCm: 60 })
        ])
    }),
    adulto: Object.freeze({
        key: 'adulto',
        label: 'Camiseta Adulto',
        shortLabel: 'Adulto',
        sizes: Object.freeze([
            Object.freeze({ size: 'P', widthCm: 52, lengthCm: 66 }),
            Object.freeze({ size: 'M', widthCm: 55, lengthCm: 68 }),
            Object.freeze({ size: 'G', widthCm: 58, lengthCm: 70 }),
            Object.freeze({ size: 'GG', widthCm: 61, lengthCm: 72 }),
            Object.freeze({ size: 'G1', widthCm: 63, lengthCm: 74 }),
            Object.freeze({ size: 'G2', widthCm: 65, lengthCm: 76 }),
            Object.freeze({ size: 'G3', widthCm: 68, lengthCm: 78 }),
            Object.freeze({ size: 'G4', widthCm: 72, lengthCm: 80 })
        ])
    })
});

const SIZE_LOOKUP = new Map();
for (const category of Object.values(UNIFORM_CATEGORIES)) {
    for (const entry of category.sizes) {
        SIZE_LOOKUP.set(`${category.key}:${entry.size}`, {
            category: category.key,
            categoryLabel: category.label,
            size: entry.size,
            widthCm: entry.widthCm,
            lengthCm: entry.lengthCm
        });
    }
}

const cleanText = (value, maxLength) => {
    if (value === undefined || value === null) return '';
    return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
};

const validateUniformLpOrder = (body = {}) => {
    if (!body || typeof body !== 'object') {
        throw new HttpError(400, 'Dados do pedido inválidos.');
    }

    const pathfinderName = cleanText(body.pathfinderName, 150);
    if (pathfinderName.length < 2) {
        throw new HttpError(400, 'Informe o nome completo do desbravador.');
    }

    const isAdult = body.isAdult === true;
    const rawResponsibleName = cleanText(body.responsibleName, 150);
    if (!isAdult && rawResponsibleName.length < 2) {
        throw new HttpError(400, 'Informe o nome completo do responsável.');
    }
    const responsibleName = isAdult ? 'Maior de idade' : rawResponsibleName;

    const rawPhone = cleanText(body.phone, 50);
    const phoneDigits = rawPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
        throw new HttpError(400, 'Informe um telefone / WhatsApp válido com DDD.');
    }

    if (body.confirmedMeasurements !== true) {
        throw new HttpError(400, 'Confirme que verificou a tabela de medidas antes de enviar.');
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
        throw new HttpError(400, 'Adicione ao menos uma camisa ao carrinho antes de enviar.');
    }
    if (body.items.length > 50) {
        throw new HttpError(400, 'O limite por envio é de 50 linhas de itens.');
    }

    const merged = new Map();
    let totalQuantity = 0;

    for (const rawItem of body.items) {
        if (!rawItem || typeof rawItem !== 'object') {
            throw new HttpError(400, 'Item de uniforme inválido.');
        }
        const categoryKey = String(rawItem.category || '').trim().toLowerCase();
        const sizeKey = String(rawItem.size || '').trim().toUpperCase();
        const quantity = Number(rawItem.quantity);

        const catalogItem = SIZE_LOOKUP.get(`${categoryKey}:${sizeKey}`);
        if (!catalogItem) {
            throw new HttpError(400, `Tamanho ou modelo inválido: ${categoryKey || '?'} / ${sizeKey || '?'}.`);
        }
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
            throw new HttpError(400, 'A quantidade de cada camisa deve ser um número inteiro entre 1 e 100.');
        }

        const key = `${categoryKey}:${sizeKey}`;
        const existing = merged.get(key);
        if (existing) {
            if (existing.quantity + quantity > 100) {
                throw new HttpError(400, `Quantidade máxima de 100 unidades excedida para ${catalogItem.categoryLabel} (${catalogItem.size}).`);
            }
            existing.quantity += quantity;
            existing.subtotal = Number((existing.quantity * UNIFORM_UNIT_PRICE).toFixed(2));
        } else {
            merged.set(key, {
                category: catalogItem.category,
                categoryLabel: catalogItem.categoryLabel,
                size: catalogItem.size,
                widthCm: catalogItem.widthCm,
                lengthCm: catalogItem.lengthCm,
                quantity,
                unitPrice: UNIFORM_UNIT_PRICE,
                subtotal: Number((quantity * UNIFORM_UNIT_PRICE).toFixed(2))
            });
        }
        totalQuantity += quantity;
    }

    if (totalQuantity < 1 || totalQuantity > 300) {
        throw new HttpError(400, 'A quantidade total do pedido deve estar entre 1 e 300 camisas.');
    }

    const totalAmount = Number((totalQuantity * UNIFORM_UNIT_PRICE).toFixed(2));

    return {
        pathfinderName,
        isAdult,
        responsibleName,
        phone: rawPhone,
        confirmedMeasurements: true,
        items: Array.from(merged.values()),
        totalQuantity,
        unitPrice: UNIFORM_UNIT_PRICE,
        totalAmount
    };
};

const formatOrderProtocol = (id) => `UNI-${String(id).padStart(4, '0')}`;

module.exports = {
    HttpError,
    UNIFORM_UNIT_PRICE,
    UNIFORM_CATEGORIES,
    validateUniformLpOrder,
    formatOrderProtocol
};
