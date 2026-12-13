const { UNIFORM_UNIT_PRICE, UNIFORM_CATEGORIES } = require('../../lib/uniformCatalog');

exports.handler = async () => ({
    statusCode: 200,
    headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff'
    },
    body: JSON.stringify({
        unitPrice: UNIFORM_UNIT_PRICE,
        categories: UNIFORM_CATEGORIES
    })
});
