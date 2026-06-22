/**
 * api.ts — Typed fetch helpers for auth and sketch endpoints.
 */

import { BACKEND_URL } from "./constants";

function getToken(): string | null {
  return localStorage.getItem("p5agent_token");
}

/** JSON headers with the bearer token attached when present. */
export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> || {}),
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const resp = await fetch(`${BACKEND_URL}${path}`, {
    ...options,
    headers,
  });
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(body.detail || `HTTP ${resp.status}`);
  }
  return resp.json();
}

// --- Auth ---

export interface AuthUser {
  user_id: string;
  email: string;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export function register(email: string, username: string, password: string, display_name?: string) {
  return request<AuthResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, username, password, display_name: display_name || "" }),
  });
}

export function login(email: string, password: string) {
  return request<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function getMe() {
  return request<AuthUser>("/api/auth/me");
}

export function updateProfile(updates: { display_name?: string; email?: string }) {
  return request<AuthUser>("/api/auth/me", {
    method: "PUT",
    body: JSON.stringify(updates),
  });
}

// --- Public user ---

export interface PublicProfile {
  username: string;
  display_name: string;
  created_at: string;
}

export function getPublicProfile(username: string) {
  return request<PublicProfile>(`/api/users/${username}`);
}

// --- Sketches ---

export interface SketchIteration {
  iteration: number;
  code: string | null;
  error: number | null;
  feedback: string | null;
}

export interface SketchItem {
  sketch_id: string;
  user_id: string;
  prompt: string;
  mode: string;
  model: string;
  token_usage: number;
  status: string;
  error: string;
  p5_code?: string;
  target_image_url?: string;
  render_image_url?: string;
  created_at: string;
  iterations?: SketchIteration[];
  event_log?: Array<Record<string, unknown>>;
}

export interface PaginatedSketches {
  items: SketchItem[];
  page: number;
  total_pages: number;
  total: number;
}

export function getOwnSketches(page = 1, limit = 10) {
  return request<PaginatedSketches>(`/api/sketches?page=${page}&limit=${limit}`);
}

export function getSketchDetail(sketchId: string) {
  return request<SketchItem>(`/api/sketches/${sketchId}`);
}

export function deleteSketch(sketchId: string) {
  return request<{ ok: boolean }>(`/api/sketches/${sketchId}`, { method: "DELETE" });
}

export function getUserSketches(username: string, page = 1, limit = 10) {
  return request<PaginatedSketches>(`/api/users/${username}/sketches?page=${page}&limit=${limit}`);
}

export function getSketchPublic(sketchId: string) {
  return request<SketchItem & { is_owner: boolean }>(`/api/sketches/${sketchId}/public`);
}
