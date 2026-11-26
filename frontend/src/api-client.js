export class AccessError extends Error {
  constructor() {
    super('Esta prueba es privada. Abre o pega el enlace completo de invitación.');
    this.name = 'AccessError';
  }
}

export async function readApiJson(response) {
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch {
    if (response.status === 401 || response.status === 403) throw new AccessError();
    if (response.status === 413) throw new Error('El archivo supera el tamaño admitido por el enlace de prueba. Usa un archivo más pequeño.');
    if (response.status >= 500) throw new Error('El motor no responde. Inténtalo de nuevo o avisa al propietario.');
    throw new Error(response.ok ? 'El servidor no devolvió una respuesta válida. Inténtalo de nuevo.' : `No se pudo completar la solicitud (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const detail = Array.isArray(data?.detail) ? data.detail.map(item => item.msg).join(' · ') : data?.detail;
    throw new Error(typeof detail === 'string' ? detail : `No se pudo completar la solicitud (HTTP ${response.status}).`);
  }
  return data;
}

export function createApiClient({fetchImpl = (...args) => fetch(...args), readAccess = () => null, onAccessRequired = () => {}, onAuthorized = () => {}} = {}) {
  let invitation = null;
  async function authorize(token) {
    if (!token) { onAccessRequired(); throw new AccessError(); }
    if (!invitation) {
      invitation = (async () => {
        const response = await fetchImpl('/api/invite?access=' + encodeURIComponent(token), {credentials:'same-origin', cache:'no-store'});
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) { onAccessRequired(); throw new AccessError(); }
          await readApiJson(response);
        }
        onAuthorized(token);
      })().finally(() => { invitation = null; });
    }
    return invitation;
  }
  async function request(url, options = {}) {
    const init = {...options, credentials:'same-origin', cache:'no-store'};
    let response = await fetchImpl(url, init);
    if (response.status === 401 || response.status === 403) {
      const token = readAccess();
      if (token) { await authorize(token); response = await fetchImpl(url, init); }
      if (response.status === 401 || response.status === 403) { onAccessRequired(); throw new AccessError(); }
    }
    return response;
  }
  return {request, authorize};
}
