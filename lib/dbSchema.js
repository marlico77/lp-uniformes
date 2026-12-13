const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS uniform_lp_orders (
    id SERIAL PRIMARY KEY,
    pathfinder_name VARCHAR(255) NOT NULL,
    is_adult BOOLEAN NOT NULL DEFAULT FALSE,
    responsible_name VARCHAR(255),
    phone VARCHAR(50) NOT NULL,
    items JSONB NOT NULL,
    total_quantity INTEGER NOT NULL CHECK (total_quantity > 0),
    unit_price NUMERIC(10, 2) NOT NULL DEFAULT 65.00 CHECK (unit_price > 0),
    total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
    confirmed_measurements BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE uniform_lp_orders ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10, 2) NOT NULL DEFAULT 65.00;
ALTER TABLE uniform_lp_orders ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE uniform_lp_orders ADD COLUMN IF NOT EXISTS is_adult BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE uniform_lp_orders ALTER COLUMN responsible_name DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_uniform_lp_orders_created_at
    ON uniform_lp_orders (created_at DESC);

CREATE TABLE IF NOT EXISTS request_limits (
    key VARCHAR(64) PRIMARY KEY,
    count INTEGER NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);
`;

let schemaInitialized = false;

async function ensureSchema(db) {
    if (schemaInitialized) return;
    await db.query(SCHEMA_SQL);
    schemaInitialized = true;
}

function resetSchemaCache() {
    schemaInitialized = false;
}

module.exports = { SCHEMA_SQL, ensureSchema, resetSchemaCache };
