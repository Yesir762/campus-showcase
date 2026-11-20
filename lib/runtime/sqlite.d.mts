import type { DatabaseSync } from "node:sqlite";

type Result = { meta: { changes: number } };
interface Statement {
  bind(...params: unknown[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<Result>;
}

export interface CampusDatabase {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<Result[]>;
}

export function connectCampusDatabase(directory: string): DatabaseSync;
export function openCampusDatabase(directory: string): CampusDatabase;
