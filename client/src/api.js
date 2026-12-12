// Thin fetch wrapper. Every request carries the signed-in person's Firebase ID token. Firebase refreshes it
// automatically, so the token is fetched fresh for each call instead of being stored.
let tokenProvider = null;
export const setTokenProvider = (fn) => { tokenProvider = fn; };
export const getAuthToken = async () => (tokenProvider ? tokenProvider() : null);

async function request(method, path, body) {
  const isForm = body instanceof FormData;
  const token = await getAuthToken();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong. Try again.');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  put: (p, b) => request('PUT', p, b),
  del: (p) => request('DELETE', p),
};

// Photos are private, so they need the auth header and can't be used as a plain <img src>.
export async function fetchPhotoUrl(assessmentId) {
  const token = await getAuthToken();
  const res = await fetch(`/api/assessments/${assessmentId}/photo`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}
