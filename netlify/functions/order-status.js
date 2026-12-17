const { getOrderWindowStatus } = require('../../lib/orderWindow');

exports.handler = async () => ({
    statusCode: 200,
    headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
    },
    body: JSON.stringify(getOrderWindowStatus())
});
