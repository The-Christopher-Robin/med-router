import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool, closePool } from '../src/services/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
    const migrationsDir = path.resolve(__dirname, '..', 'db', 'migrations');
    const entries = (await fs.readdir(migrationsDir))
        .filter(f => f.endsWith('.sql'))
        .sort();

    const pool = getPool();
    for (const file of entries) {
        const full = path.join(migrationsDir, file);
        const sql = await fs.readFile(full, 'utf8');
        process.stdout.write(`applying ${file}... `);
        await pool.query(sql);
        process.stdout.write('ok\n');
    }
    await closePool();
}

main().catch(err => {
    console.error('migrate failed:', err);
    process.exit(1);
});
