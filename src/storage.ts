import type { StorageAdapter } from "grammy";
import { db } from "./db";

export class SqliteSessionStorage<T> implements StorageAdapter<T> {
  private getStmt: any;
  private setStmt: any;
  private deleteStmt: any;
  private hasStmt: any;

  constructor() {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.getStmt = db.prepare("SELECT value FROM sessions WHERE key = ?");
    this.setStmt = db.prepare("INSERT OR REPLACE INTO sessions (key, value) VALUES (?, ?)");
    this.deleteStmt = db.prepare("DELETE FROM sessions WHERE key = ?");
    this.hasStmt = db.prepare("SELECT 1 FROM sessions WHERE key = ?");
  }

  read(key: string): T | undefined {
    const row = this.getStmt.get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return undefined;
    }
  }

  write(key: string, value: T): void {
    this.setStmt.run(key, JSON.stringify(value));
  }

  delete(key: string): void {
    this.deleteStmt.run(key);
  }

  has(key: string): boolean {
    return !!this.hasStmt.get(key);
  }
}
