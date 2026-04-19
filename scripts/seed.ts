import { getPool, closePool } from '../src/services/db.js';

// Handful of specialists spanning enough ICD-10 chapters that the router has
// meaningful choices in the load test. NPIs here are placeholders.

const specialists = [
    {
        npi: '1000000001',
        name: 'Harborview Cardiology Clinic',
        icd10: ['I10', 'I11', 'I20', 'I21', 'I25', 'I48', 'I50'],
        cpt: ['93000', '93306', '99214'],
    },
    {
        npi: '1000000002',
        name: 'Sound Endocrinology',
        icd10: ['E10', 'E11', 'E13', 'E66', 'E78', 'E87'],
        cpt: ['83036', '82947', '99214'],
    },
    {
        npi: '1000000003',
        name: 'Puget Neurology Partners',
        icd10: ['G20', 'G35', 'G40', 'G43', 'G45', 'I63'],
        cpt: ['95812', '95819', '99204'],
    },
    {
        npi: '1000000004',
        name: 'Elliott Bay Pulmonology',
        icd10: ['J18', 'J44', 'J45', 'J80', 'J96'],
        cpt: ['94010', '94060', '99213'],
    },
    {
        npi: '1000000005',
        name: 'Cascade Orthopedic Group',
        icd10: ['M17', 'M25', 'M54', 'S72', 'S82'],
        cpt: ['73562', '29881', '99214'],
    },
    {
        npi: '1000000006',
        name: 'Ballard Primary Care',
        icd10: ['J06', 'J20', 'K21', 'M79', 'R05', 'R10', 'R51'],
        cpt: ['99213', '99214', '99395'],
    },
];

async function main() {
    const pool = getPool();
    const tenants = ['demo-clinic', 'acme-health'];

    for (const slug of tenants) {
        await pool.query(
            `INSERT INTO tenants (slug, display_name)
             VALUES ($1, $1)
             ON CONFLICT (slug) DO NOTHING`,
            [slug],
        );
    }

    for (const s of specialists) {
        await pool.query(
            `INSERT INTO specialists (npi, display_name, icd10_prefixes, cpt_codes)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (npi) DO UPDATE
                SET display_name = EXCLUDED.display_name,
                    icd10_prefixes = EXCLUDED.icd10_prefixes,
                    cpt_codes = EXCLUDED.cpt_codes`,
            [s.npi, s.name, s.icd10, s.cpt],
        );
    }

    console.log(`seeded ${tenants.length} tenant(s) and ${specialists.length} specialist(s)`);
    await closePool();
}

main().catch(err => {
    console.error('seed failed:', err);
    process.exit(1);
});
