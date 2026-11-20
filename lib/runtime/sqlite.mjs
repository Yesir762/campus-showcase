import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function connectCampusDatabase(directory) {
  const db = new DatabaseSync(join(directory, "campus.sqlite"), { timeout: 5000 });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
  return db;
}

function statement(db, sql, args) {
  return {
    bind(...params) { return statement(db, sql, params); },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { return execute(db, sql, args); },
    execute() { return execute(db, sql, args); },
  };
}

function execute(db, sql, args) {
  const result = db.prepare(sql).run(...args);
  return { meta: { changes: Number(result.changes) } };
}

export function openCampusDatabase(directory) {
  const db = connectCampusDatabase(directory);
  return {
    prepare(sql) { return statement(db, sql, []); },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((item) => item.execute());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
