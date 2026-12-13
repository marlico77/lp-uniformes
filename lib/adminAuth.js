const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { HttpError } = require('./uniformCatalog');

const TOKEN_TTL_SECONDS = 12 * 60 * 60; // 12 horas

const getSigningSecret = () => {
    const raw = process.env.ADMIN_TOKEN_SECRET
        || process.env.JWT_SECRET
        || process.env.ADMIN_PASSWORD
        || process.env.DATABASE_URL
        || 'lp-uniformes-fallback-secret';
    return crypto.createHash('sha256').update(`lp-uniformes-admin|${raw}`).digest();
};

const signAdminToken = (payload) => {
    const data = {
        ...payload,
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS
    };
    const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
};

const verifyAdminToken = (token) => {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, providedSig] = parts;
    const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
        if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
        return parsed;
    } catch {
        return null;
    }
};

const safeStringEqual = (a, b) => {
    const bufA = Buffer.from(String(a ?? ''), 'utf8');
    const bufB = Buffer.from(String(b ?? ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
};

const authenticateAdminCredentials = async (db, { username, password }) => {
    const cleanPassword = typeof password === 'string' ? password : '';
    const cleanUser = typeof username === 'string' ? username.trim() : '';

    if (!cleanPassword) {
        throw new HttpError(400, 'Informe a senha de acesso.');
    }

    // 1. Suporte opcional a senha exclusiva via variável de ambiente ADMIN_PASSWORD
    const envPassword = process.env.ADMIN_PASSWORD;
    const envUser = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
    if (envPassword && safeStringEqual(cleanPassword, envPassword)) {
        if (!cleanUser || cleanUser.toLowerCase() === envUser) {
            return { username: cleanUser || envUser, role: 'admin', source: 'env' };
        }
    }

    // 2. Autenticação integrada com a tabela users do sistema Tribo de Davi (admin / secretário)
    if (!cleanUser) {
        throw new HttpError(400, 'Informe seu usuário e senha.');
    }

    let userRow = null;
    try {
        const result = await db.query(
            `SELECT id, username, password_hash, role
             FROM users
             WHERE LOWER(username) = LOWER($1)
             LIMIT 1`,
            [cleanUser]
        );
        userRow = result.rows[0] || null;
    } catch (err) {
        // Caso o banco não possua tabela users (instância isolada sem gestao-financeira)
        if (err.code === '42P01') {
            throw new HttpError(401, 'Credenciais inválidas.');
        }
        throw err;
    }

    if (!userRow || !userRow.password_hash) {
        throw new HttpError(401, 'Usuário ou senha inválidos.');
    }

    const valid = await bcrypt.compare(cleanPassword, userRow.password_hash);
    if (!valid) {
        throw new HttpError(401, 'Usuário ou senha inválidos.');
    }

    if (!['admin', 'secretário'].includes(userRow.role)) {
        throw new HttpError(403, 'Apenas administradores ou secretaria podem acessar este painel.');
    }

    // Verifica se a conta não foi desativada (coluna opcional da migração 005)
    try {
        const statusRes = await db.query('SELECT account_status FROM users WHERE id = $1', [userRow.id]);
        if (statusRes.rows[0]?.account_status === 'disabled') {
            throw new HttpError(401, 'Conta desativada. Procure um administrador.');
        }
    } catch (err) {
        if (err instanceof HttpError) throw err;
        // Ignora se a coluna account_status não existir em bancos antigos
    }

    return {
        id: userRow.id,
        username: userRow.username,
        role: userRow.role,
        source: 'db'
    };
};

const requireAdminAuth = (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const bearer = /^Bearer (.+)$/i.exec(authHeader);
    const token = bearer?.[1];
    const admin = verifyAdminToken(token);
    if (!admin) {
        return res.status(401).json({ error: 'Sessão expirada ou não autorizada. Faça login novamente.' });
    }
    req.admin = admin;
    next();
};

module.exports = {
    signAdminToken,
    verifyAdminToken,
    authenticateAdminCredentials,
    requireAdminAuth
};
