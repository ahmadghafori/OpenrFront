import axios from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'https://api.openr.ir';
export const api = axios.create({ baseURL, headers: { 'Content-Type': 'application/json' }, timeout: 60000 });

let accessToken = localStorage.getItem('openr_access_token');
let refreshToken = localStorage.getItem('openr_refresh_token');
let refreshing: Promise<string | null> | null = null;
let sessionTouchedThisPage = false;

const SESSION_EXPIRED_EVENT = 'openr:session-expired';
const isPublicAuthRequest = (url?: string) =>
  /\/api\/auth\/(login|register|refresh)(?:$|\?)/i.test(url || '');

function notifySessionExpired() {
  clearTokens();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
}

export function saveTokens(access: string, refresh: string) {
  accessToken = access;
  refreshToken = refresh;
  localStorage.setItem('openr_access_token', access);
  localStorage.setItem('openr_refresh_token', refresh);
  sessionTouchedThisPage = true;
}
export function clearTokens() {
  accessToken = null;
  refreshToken = null;
  localStorage.removeItem('openr_access_token');
  localStorage.removeItem('openr_refresh_token');
  sessionTouchedThisPage = false;
}
export function hasSession() { return Boolean(accessToken && refreshToken); }
export function onSessionExpired(handler: () => void) {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(SESSION_EXPIRED_EVENT, handler);
  return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handler);
}

async function refreshSession(): Promise<string | null> {
  if (!refreshToken) return null;
  refreshing ??= axios.post(`${baseURL}/api/auth/refresh`, { refreshToken }, {
    headers: { 'Content-Type': 'application/json' },
    timeout: 30000
  }).then(({ data }) => {
    if (!data?.accessToken || !data?.refreshToken) throw new Error('Refresh response did not contain a token pair.');
    saveTokens(data.accessToken, data.refreshToken);
    return data.accessToken as string;
  }).catch(() => {
    notifySessionExpired();
    return null;
  }).finally(() => { refreshing = null; });
  return refreshing;
}

api.interceptors.request.use(async config => {
  // On the first protected API call after each page visit, rotate the refresh
  // token even if the access JWT has not expired. This makes the 24-hour window
  // genuinely idle-based from the user's latest return to the application.
  if (accessToken && refreshToken && !sessionTouchedThisPage && !isPublicAuthRequest(config.url)) {
    sessionTouchedThisPage = true;
    const token = await refreshSession();
    if (!token) throw new axios.CanceledError('Session expired');
    config.headers.Authorization = `Bearer ${token}`;
    return config;
  }
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

api.interceptors.response.use(response => response, async error => {
  const original = error.config;
  if (error.response?.status !== 401 || isPublicAuthRequest(original?.url)) {
    return Promise.reject(error);
  }

  // A second 401 after refresh means the new credentials are not accepted.
  if (!original || original._retried || !refreshToken) {
    notifySessionExpired();
    return Promise.reject(error);
  }

  original._retried = true;
  const token = await refreshSession();
  if (!token) return Promise.reject(error);

  original.headers = original.headers || {};
  original.headers.Authorization = `Bearer ${token}`;
  return api(original);
});

export type Model = { id: string; code: string; displayName: string; providerCode: string; contextWindow?: number; capabilities: string[]; inputPricePerMillion?: number; outputPricePerMillion?: number; currency?: string };
export type Conversation = { id: string; title: string; updatedAtUtc: string; createdAtUtc: string; isArchived: boolean };
export type Message = { id: string; conversationId: string; role: string; content: string; modelId?: string; createdAtUtc: string };
export type Balance = { balance?: number; availableBalance?: number; currency?: string; [key: string]: unknown };
export const authApi = {
  login: (email: string, password: string) => api.post('/api/auth/login', { email, password }),
  register: (email: string, displayName: string, password: string) => api.post('/api/auth/register', { email, displayName, password }),
  logout: () => api.post('/api/auth/logout')
};
export const userApi = {
  models: () => api.get<Model[]>('/api/models'),
  conversations: () => api.get<Conversation[]>('/api/chat/conversations/'),
  createConversation: (title: string) => api.post<Conversation>('/api/chat/conversations/', { title }),
  messages: (id: string) => api.get<Message[]>(`/api/chat/conversations/${id}/messages`),
  send: (id: string, content: string, modelId: string) => api.post(`/api/chat/conversations/${id}/messages`, { content, modelId }),
  auto: (prompt: string, authorizedModelIds: string[]) => api.post('/api/ai/auto', { prompt, authorizedModelIds }),
  balance: () => api.get<Balance>('/api/billing/balance')
};
