import type { SupabaseClient, User } from '@supabase/supabase-js';
import { hasAdminRole } from './auth';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

let supabaseClientPromise: Promise<SupabaseClient | null> | null = null;
let missingCredentialsWarned = false;

async function getSupabaseClient(): Promise<SupabaseClient | null> {
  if (!supabaseUrl || !supabaseAnonKey) {
    if (!missingCredentialsWarned) {
      missingCredentialsWarned = true;
      console.warn('[Supabase] Missing credentials in environment variables.');
    }
    return null;
  }
  if (!supabaseClientPromise) {
    supabaseClientPromise = import('@supabase/supabase-js')
      .then(({ createClient }) => createClient(supabaseUrl, supabaseAnonKey))
      .catch((err) => {
        console.error('[Supabase] Failed to initialize client:', err);
        supabaseClientPromise = null;
        return null;
      });
  }
  return supabaseClientPromise;
}

let hasActiveSession = false;

function hasPotentialSession(): boolean {
  if (hasActiveSession) return true;
  try {
    return typeof localStorage !== 'undefined' && Object.keys(localStorage).some((key) => /^sb-.*-auth-token$/.test(key));
  } catch { return false; }
}

export async function fetchBlogs(): Promise<Record<string, unknown>[]> {
  return loadCollection('blogs');
}

export async function getCollection(collectionName: string): Promise<Record<string, unknown>[]> {
  return collectionName === 'blogs' ? fetchBlogs() : loadCollection(collectionName);
}

async function loadCollection(collectionName: string): Promise<Record<string, unknown>[]> {
  let isAuth = false;
  let client: SupabaseClient | null = null;
  if (hasPotentialSession()) {
    client = await getSupabaseClient();
    if (client) {
      const { data } = await client.auth.getSession();
      isAuth = Boolean(data?.session);
      hasActiveSession = isAuth;
    }
  }
  // Authenticated reads bypass the public CDN so newly published posts appear immediately.
  if (collectionName === 'blogs' && !isAuth) {
    try {
      const res = await fetch('/api/blogs', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      const data: unknown = res.ok ? await res.json() : null;
      if (Array.isArray(data)) {
        return data.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && !Array.isArray(row));
      }
    } catch (err) {
      console.warn('[Supabase Proxy] /api/blogs fetch failed, using direct SDK client fallback:', err);
    }
  }

  client ??= await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not initialized due to missing environment variables.');
  }
  const { data, error } = await client
    .from(collectionName)
    .select('*');
  if (error) {
    console.error(`Error fetching from ${collectionName}:`, error.message);
    throw error;
  }
  return data || [];
}

export async function addDocument(
  collectionName: string,
  data: Record<string, unknown>
): Promise<{ id: string }> {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not initialized due to missing environment variables.');
  }
  const cleanData = { ...data };
  // Remove fields that might cause primary key conflicts or type mismatches
  delete cleanData.id;
  delete cleanData._id;

  const { data: inserted, error } = await client
    .from(collectionName)
    .insert([cleanData])
    .select();
  if (error) {
    console.error(`Error adding doc to ${collectionName}:`, error.message);
    throw error;
  }
  const doc = inserted?.[0];
  if (typeof doc?.id !== 'string' || !doc.id.trim()) throw new Error('Inserted document has no valid id.');
  return { id: doc.id };
}

export async function updateDocument(
  collectionName: string,
  docId: string,
  data: Record<string, unknown>
): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not initialized due to missing environment variables.');
  }
  const cleanData = { ...data };
  delete cleanData.id;
  delete cleanData._id;

  const { error } = await client
    .from(collectionName)
    .update(cleanData)
    .eq('id', docId);
  if (error) {
    console.error(`Error updating doc in ${collectionName}:`, error.message);
    throw error;
  }
}

export async function deleteDocument(
  collectionName: string,
  docId: string
): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not initialized due to missing environment variables.');
  }
  const { error } = await client
    .from(collectionName)
    .delete()
    .eq('id', docId);
  if (error) {
    console.error(`Error deleting doc from ${collectionName}:`, error.message);
    throw error;
  }
}

// Authentication Helpers
export async function loginAdmin(email: string, password: string): Promise<User> {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase client is not initialized due to missing environment variables.');
  }
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (error) {
    throw error;
  }
  if (!hasAdminRole(data.user)) {
    await client.auth.signOut();
    hasActiveSession = false;
    throw new Error('This account does not have administrator access.');
  }
  hasActiveSession = true;
  return data.user;
}

export async function logoutAdmin(): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) {
    return;
  }
  const { error } = await client.auth.signOut();
  if (error) {
    throw error;
  }
  hasActiveSession = false;
}

export async function getCurrentAdminUser(): Promise<User | null> {
  const client = await getSupabaseClient();
  if (!client) {
    return null;
  }
  const { data: { user }, error } = await client.auth.getUser();
  if (error) {
    return null;
  }
  return hasAdminRole(user) ? user : null;
}
