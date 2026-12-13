exports.handler = async () => ({
    statusCode: 200,
    headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff'
    },
    body: JSON.stringify({
        ok: true,
        databaseConfigured: Boolean(process.env.DATABASE_URL)
    })
});
