import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'fs-extra';

const __filename = fileURLToPath(import.meta.url);
export const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
export const SESSION_FILE = path.join(DATA_DIR, 'session.json');

export async function ensureStorage() {
  await fs.ensureDir(DATA_DIR);
  await fs.ensureDir(OUTPUT_DIR);
}
