import { MIGRATIONS } from './migrate.mjs';

const migration = MIGRATIONS.find(({ version }) => version === 2);
const triggers = [...migration.sql.matchAll(/^CREATE TRIGGER IF NOT EXISTS (\w+)[\s\S]*?^END;/gm)];

function storedTriggerSql(sql) {
  return sql?.replace(/\r\n/g, '\n').replace(/^CREATE TRIGGER IF NOT EXISTS /, 'CREATE TRIGGER ').replace(/;$/, '');
}

export function hasVendorReviewCapability(db) {
  if (![2, 3].includes(db.prepare('PRAGMA main.user_version').get().user_version)) return false;

  const revision = db.prepare(
    "SELECT type, [notnull] AS required, dflt_value FROM pragma_table_info('vendors', 'main') WHERE name = 'review_revision'",
  ).get();
  if (revision?.type !== 'INTEGER' || revision.required !== 1 || revision.dflt_value !== '1') return false;

  const trigger = db.prepare("SELECT sql FROM main.sqlite_schema WHERE type = 'trigger' AND name = ?");
  return triggers.length > 0 && triggers.every(([sql, name]) => storedTriggerSql(trigger.get(name)?.sql) === storedTriggerSql(sql));
}
