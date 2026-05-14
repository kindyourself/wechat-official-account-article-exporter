import fs from 'fs-extra';
import { SESSION_FILE } from './config.js';

const EMPTY_SESSION = {
  cookie: '',
  token: '',
  userAgent: '',
  updatedAt: null,
  source: null
};

export async function getSession() {
  const exists = await fs.pathExists(SESSION_FILE);
  if (!exists) return { ...EMPTY_SESSION };

  try {
    const data = await fs.readJson(SESSION_FILE);
    return { ...EMPTY_SESSION, ...data };
  } catch {
    return { ...EMPTY_SESSION };
  }
}

export async function saveSession(partial) {
  const previous = await getSession();
  const session = {
    ...previous,
    ...partial,
    updatedAt: new Date().toISOString()
  };
  await fs.writeJson(SESSION_FILE, session, { spaces: 2 });
  return session;
}

export async function clearSession() {
  await fs.remove(SESSION_FILE);
  return { ...EMPTY_SESSION };
}

export function hasUsableSession(session) {
  return Boolean(session?.cookie && session?.token);
}
