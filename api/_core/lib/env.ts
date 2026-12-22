export const DEFAULT_ALLOWED_EMAIL = 'a.jian0629@gmail.com';

export type DataBackend = 'supabase' | 'firebase';

interface EnvRecord {
  DATA_BACKEND?: string;
  DATABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_DOMAIN?: string;
  FIREBASE_STORAGE_BUCKET?: string;
  FIREBASE_MESSAGING_SENDER_ID?: string;
  FIREBASE_APP_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  JWT_SECRET?: string;
  ALLOWED_EMAIL?: string;
  DATABASE_SSL_REJECT_UNAUTHORIZED?: string;
  URL?: string;
  DEPLOY_PRIME_URL?: string;
  APP_ORIGIN?: string;
}

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export function getDataBackend(env: Pick<EnvRecord, 'DATA_BACKEND' | 'FIREBASE_PROJECT_ID'> = process.env): DataBackend {
  const explicit = env.DATA_BACKEND?.trim().toLowerCase();
  if (explicit === 'firebase') {
    return 'firebase';
  }
  if (explicit === 'supabase') {
    return 'supabase';
  }
  if (env.FIREBASE_PROJECT_ID?.trim()) {
    return 'firebase';
  }
  return 'supabase';
}

export function isFirebaseBackend(env: Pick<EnvRecord, 'DATA_BACKEND' | 'FIREBASE_PROJECT_ID'> = process.env): boolean {
  return getDataBackend(env) === 'firebase';
}

export function getFirebasePublicConfig(
  env: Pick<
    EnvRecord,
    | 'FIREBASE_API_KEY'
    | 'FIREBASE_AUTH_DOMAIN'
    | 'FIREBASE_PROJECT_ID'
    | 'FIREBASE_STORAGE_BUCKET'
    | 'FIREBASE_MESSAGING_SENDER_ID'
    | 'FIREBASE_APP_ID'
  > = process.env,
): FirebasePublicConfig | null {
  const apiKey = env.FIREBASE_API_KEY?.trim();
  const authDomain = env.FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const appId = env.FIREBASE_APP_ID?.trim();
  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }
  const storageBucket = env.FIREBASE_STORAGE_BUCKET?.trim();
  const messagingSenderId = env.FIREBASE_MESSAGING_SENDER_ID?.trim();
  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
  };
}

export class NemoProtectionError extends Error {
  constructor(varName: 'DATABASE_URL' | 'SUPABASE_URL') {
    super(`Nemo protection triggered: ${varName} references forbidden target "nemo".`);
    this.name = 'NemoProtectionError';
  }
}

export function assertNotNemoTarget(env: Pick<EnvRecord, 'DATABASE_URL' | 'SUPABASE_URL'> = process.env): void {
  if (env.DATABASE_URL && /nemo/i.test(env.DATABASE_URL)) {
    throw new NemoProtectionError('DATABASE_URL');
  }
  if (env.SUPABASE_URL && /nemo/i.test(env.SUPABASE_URL)) {
    throw new NemoProtectionError('SUPABASE_URL');
  }
}

export function getAllowedEmail(env: Pick<EnvRecord, 'ALLOWED_EMAIL'> = process.env): string {
  const configured = env.ALLOWED_EMAIL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_ALLOWED_EMAIL).toLowerCase();
}

export function getJwtSecretBytes(env: Pick<EnvRecord, 'JWT_SECRET'> = process.env): Uint8Array {
  const secret = env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET environment variable must be configured (>= 32 characters).');
  }
  return new TextEncoder().encode(secret);
}

export function getSupabaseClientConfig(
  env: Pick<EnvRecord, 'DATABASE_URL' | 'SUPABASE_URL' | 'SUPABASE_ANON_KEY'> = process.env,
): { supabaseUrl: string; supabaseAnonKey: string } {
  assertNotNemoTarget(env);
  const supabaseUrl = env.SUPABASE_URL?.trim();
  const supabaseAnonKey = env.SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL environment variable is required.');
  }
  if (!supabaseAnonKey) {
    throw new Error('SUPABASE_ANON_KEY environment variable is required.');
  }
  return { supabaseUrl, supabaseAnonKey };
}

export function getSupabaseServiceRoleConfig(
  env: Pick<EnvRecord, 'DATABASE_URL' | 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'> = process.env,
): { supabaseUrl: string; serviceRoleKey: string } {
  assertNotNemoTarget(env);
  const supabaseUrl = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL environment variable is required.');
  }
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY environment variable is required for Storage access.');
  }
  return { supabaseUrl, serviceRoleKey };
}

export function getDatabaseSslRejectUnauthorized(
  env: Pick<EnvRecord, 'DATABASE_SSL_REJECT_UNAUTHORIZED'> = process.env,
): boolean {
  return env.DATABASE_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === 'true';
}
