/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AUTH_PROVIDER?: "google" | "firebase";
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_VAPID_KEY?: string;
  readonly VITE_GOOGLE_CLIENT_ID: string;
  readonly VITE_REGISTRY_SPREADSHEET_ID: string;
  readonly VITE_GAS_ADMIN_URL?: string;
  readonly VITE_GAS_PROXY_URL?: string;
  readonly VITE_BASE_PATH?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv; }

// Google Identity Services typings (minimum subset)
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            login_hint?: string;
            callback: (resp: { access_token: string; expires_in: number }) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        };
        id: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential: string }) => void;
            auto_select?: boolean;
            login_hint?: string;
            use_fedcm_for_button?: boolean;
            button_auto_select?: boolean;
          }) => void;
          prompt: () => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}
export {};
