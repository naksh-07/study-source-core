/**
 * Procedural Database Client (`procedural_db_client.js`)
 * 
 * High-performance access layer for procedural contracts and archetypes.
 * Interfaces with `resources/procedural.db` via native `better-sqlite3` with zero external daemons.
 * Fails closed with an explicit error if `procedural.db` is missing or unreadable and no
 * populated JSON contract fallback exists.
 */

const fs = require('fs');
const path = require('path');

let betterDbInstance = null;
let sqlJsDbInstance = null;
let contractsCache = null;
let lastNativeDbError = null;

const DB_PATH = path.resolve(__dirname, '../resources/procedural.db');
const JSON_PATH = path.resolve(__dirname, '../resources/schemas/studylab-canonical-contracts.json');

/**
 * Initializes and caches the native `better-sqlite3` Database connection.
 */
function getNativeDb() {
    if (betterDbInstance) return betterDbInstance;

    if (fs.existsSync(DB_PATH)) {
        try {
            const Database = require('better-sqlite3');
            betterDbInstance = new Database(DB_PATH, { readonly: true, timeout: 5000 });
            betterDbInstance.pragma('busy_timeout = 5000');
            lastNativeDbError = null;
            return betterDbInstance;
        } catch (e) {
            lastNativeDbError = e;
        }
    }

    return null;
}

/**
 * Initializes sql.js fallback database instance (if better-sqlite3 is unavailable).
 */
async function getSqlJsDb() {
    if (sqlJsDbInstance) return sqlJsDbInstance;

    if (fs.existsSync(DB_PATH)) {
        try {
            const initSqlJs = require('sql.js');
            const SQL = await initSqlJs();
            const fileBuffer = fs.readFileSync(DB_PATH);
            sqlJsDbInstance = new SQL.Database(fileBuffer);
            return sqlJsDbInstance;
        } catch (e) {
            console.warn(`[procedural_db_client] sql.js initialization failed: ${e.message}`);
        }
    }

    return null;
}

/**
 * Backward compatible getDb accessor (returns native db or sql.js db).
 */
async function getDb() {
    const nativeDb = getNativeDb();
    if (nativeDb) return nativeDb;
    return await getSqlJsDb();
}

/**
 * Normalizes a JSON contract store into a { [contract_key]: payload } dictionary.
 * Rejects empty/placeholder JSON stubs by throwing an explicit fail-closed error.
 */
function loadValidatedJsonContracts(jsonPath) {
    if (!fs.existsSync(jsonPath)) {
        return null;
    }
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') {
        return null;
    }

    const normalized = {};
    if (Array.isArray(parsed)) {
        for (const item of parsed) {
            const k = item && (item.contract_key || item.family_id || item.skill_id || item.id);
            if (k) normalized[k] = item;
        }
    } else if (Array.isArray(parsed.contracts)) {
        for (const item of parsed.contracts) {
            const k = item && (item.contract_key || item.family_id || item.skill_id || item.id);
            if (k) normalized[k] = item;
        }
    } else {
        for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === 'object' && !Array.isArray(v) && (v.contract || v.archetypes || v.family_id || v.skill_id)) {
                normalized[k] = v;
            }
        }
    }

    return Object.keys(normalized).length > 0 ? normalized : null;
}

/**
 * Synchronous sub-millisecond contract lookup by key, family_id, or skill_id.
 */
function getContractByKeySync(key) {
    if (!key) return null;

    const nativeDb = getNativeDb();
    if (nativeDb) {
        try {
            const stmt = nativeDb.prepare(`
                SELECT payload_json FROM canonical_contracts 
                WHERE contract_key = ? 
                   OR family_id = ? 
                   OR skill_id = ? 
                LIMIT 1
            `);
            const row = stmt.get(key, key, key);
            if (row && row.payload_json) {
                return JSON.parse(row.payload_json);
            }
            return null;
        } catch (e) {
            lastNativeDbError = e;
            console.warn(`[procedural_db_client] Native SQLite query failed: ${e.message}`);
        }
    }

    // Fallback to validated contract cache (fails closed if DB and JSON are both unavailable)
    const all = getAllContractsSync();
    return Object.hasOwn(all, key) ? all[key] : null;
}

/**
 * Asynchronous retrieval of canonical contract (preserves async contract interface).
 */
async function getContractByKey(key) {
    return getContractByKeySync(key);
}

/**
 * Synchronous retrieval of all contracts.
 * Prioritizes querying procedural.db via better-sqlite3, completely bypassing the JSON monolith.
 * Fails closed if procedural.db is missing/unreadable and no populated JSON contract store exists.
 */
function getAllContractsSync() {
    if (contractsCache) return contractsCache;

    const nativeDb = getNativeDb();
    if (nativeDb) {
        try {
            const rows = nativeDb.prepare('SELECT contract_key, payload_json FROM canonical_contracts').all();
            contractsCache = {};
            for (const r of rows) {
                contractsCache[r.contract_key] = JSON.parse(r.payload_json);
            }
            return contractsCache;
        } catch (e) {
            lastNativeDbError = e;
            console.warn(`[procedural_db_client] Native DB bulk read failed: ${e.message}`);
        }
    }

    // Check optional populated JSON contract fallback (rejects empty stub {"version":"1.0.0","contracts":[]})
    try {
        const jsonContracts = loadValidatedJsonContracts(JSON_PATH);
        if (jsonContracts) {
            contractsCache = jsonContracts;
            return contractsCache;
        }
    } catch (e) {
        throw new Error(`[PROCEDURAL_DB_UNAVAILABLE] Failed to read procedural.db (${DB_PATH}) and fallback JSON (${JSON_PATH}) failed to parse: ${e.message}`);
    }

    const reason = lastNativeDbError ? lastNativeDbError.message : (fs.existsSync(DB_PATH) ? 'unable to open SQLite database' : 'database file not found');
    throw new Error(`[PROCEDURAL_DB_UNAVAILABLE] Cannot load canonical contracts from procedural.db (${DB_PATH}): ${reason}. No populated JSON contract fallback exists.`);
}

module.exports = {
    getDb,
    getNativeDb,
    getContractByKey,
    getContractByKeySync,
    getAllContractsSync,
    DB_PATH,
    JSON_PATH
};
