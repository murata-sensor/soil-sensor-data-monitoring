export function requireProxyUrl(value: string | undefined): string {
  const url = value?.trim();
  if (!url) throw new Error("設定が不足しています: VITE_GAS_PROXY_URL");
  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error("VITE_GAS_PROXY_URL に有効な HTTPS URL を指定してください。");
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
    throw new Error("VITE_GAS_PROXY_URL に有効な HTTPS URL を指定してください。");
  }
  return endpoint.href;
}

export function requireFirebaseProxyConfig(env: Record<string, string | undefined>) {
  const apiKey = env.VITE_FIREBASE_API_KEY?.trim();
  const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim();
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  if (!apiKey || !projectId || !authDomain) {
    throw new Error("設定が不足しています: VITE_FIREBASE_API_KEY、VITE_FIREBASE_PROJECT_ID、VITE_FIREBASE_AUTH_DOMAIN");
  }
  requireProxyUrl(env.VITE_GAS_PROXY_URL);
  return { apiKey, projectId, authDomain };
}
