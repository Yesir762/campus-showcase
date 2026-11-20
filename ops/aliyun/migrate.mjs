import { mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import { connectCampusDatabase } from "../../lib/runtime/sqlite.mjs";

const directory = process.env.CAMPUS_DATA_DIR;
if (!directory || !isAbsolute(directory)) throw new Error("CAMPUS_DATA_DIR must be an absolute path");
mkdirSync(directory, { recursive: true, mode: 0o700 });
const db = connectCampusDatabase(directory);
const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8"));

try {
  db.exec("CREATE TABLE IF NOT EXISTS campus_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL);");
  for (const { tag } of journal.entries) {
    if (basename(tag) !== tag) throw new Error("Invalid migration name");
    const sql = readFileSync(new URL(`../../drizzle/${tag}.sql`, import.meta.url), "utf8");
    const hash = createHash("sha256").update(sql).digest("hex");
    db.exec("BEGIN IMMEDIATE");
    try {
      const recorded = db.prepare("SELECT sha256 FROM campus_migrations WHERE name=?").get(tag);
      if (recorded?.sha256 !== hash) {
        if (recorded) throw new Error(`Applied migration changed: ${tag}`);
        db.exec(sql);
        db.prepare("INSERT INTO campus_migrations VALUES (?,?)").run(tag, hash);
        console.log(`Applied ${tag}`);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
} finally {
  db.close();
}
