import { PROBLEM_CONTENT_TYPE, type Problem, type TokenResponse } from '@lifebook/shared';
import { ApiError } from './api-error';

export interface TransportOptions {
  baseUrl: string;
  /**
   * Where `/v1/auth/*` requests go, if not to `baseUrl`. The web app sends them to its own origin,
   * so the refresh cookie is first-party wherever the API is hosted.
   */
  authBaseUrl?: string;
  /** Sent as `X-Client`, e.g. `web/0.1.0` (web clients get the refresh token as an httpOnly cookie). */
  client: string;
  /** Mobile only: the stored refresh token. Web clients rely on the cookie and omit this. */
  getRefreshToken?: () => string | null | Promise<string | null>;
  /** Called after every successful login or refresh (mobile stores the rotated refresh token). */
  onTokens?: (tokens: TokenResponse) => void | Promise<void>;
  /** Called when the session is gone (refresh failed): the app should show the sign-in screen. */
  onSessionExpired?: () => void;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** Send the access token (default true). */
  auth?: boolean;
  signal?: AbortSignal | undefined;
}

/**
 * HTTP layer shared by web and mobile. Keeps the access token in memory only, refreshes it once
 * on a 401 and retries the request, and shares one refresh between concurrent callers.
 */
export class Transport {
  #accessToken: string | null = null;
  #refreshing: Promise<boolean> | null = null;
  readonly #fetch: typeof fetch;

  constructor(private readonly options: TransportOptions) {
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  get hasAccessToken(): boolean {
    return this.#accessToken !== null;
  }

  async setTokens(tokens: TokenResponse): Promise<void> {
    this.#accessToken = tokens.accessToken;
    await this.options.onTokens?.(tokens);
  }

  clearTokens(): void {
    this.#accessToken = null;
  }

  /**
   * Exchanges the refresh token for a new access token. Concurrent calls share one request.
   * False means the session is over; throws when the server could not answer, which says nothing
   * about the session.
   */
  refresh(): Promise<boolean> {
    this.#refreshing ??= this.#doRefresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const auth = options.auth ?? true;
    let response = await this.#send(method, path, options, auth);
    if (response.status === 401 && auth) {
      if (await this.refresh()) {
        response = await this.#send(method, path, options, auth);
      }
      if (response.status === 401) {
        this.clearTokens();
        this.options.onSessionExpired?.();
      }
    }
    return this.#parse<T>(response);
  }

  /**
   * Opens a long-lived authenticated response, such as the Server-Sent Events stream, and hands
   * back the raw Response for the caller to read. Refreshes the token once on a 401.
   */
  async openStream(path: string, signal?: AbortSignal): Promise<Response> {
    const options: RequestOptions = { headers: { accept: 'text/event-stream' }, signal };
    let response = await this.#send('GET', path, options, true);
    if (response.status === 401 && (await this.refresh())) {
      response = await this.#send('GET', path, options, true);
    }
    if (response.status === 401) {
      this.clearTokens();
      this.options.onSessionExpired?.();
    }
    if (!response.ok) return this.#parse<never>(response);
    return response;
  }

  async #doRefresh(): Promise<boolean> {
    const refreshToken = (await this.options.getRefreshToken?.()) ?? null;
    const response = await this.#send(
      'POST',
      '/v1/auth/refresh',
      refreshToken ? { body: { refreshToken } } : {},
      false,
    );
    if (response.status === 429 || response.status >= 500) return this.#parse<never>(response);
    if (!response.ok) {
      this.clearTokens();
      return false;
    }
    await this.setTokens((await response.json()) as TokenResponse);
    return true;
  }

  #send(method: string, path: string, options: RequestOptions, auth: boolean): Promise<Response> {
    const { baseUrl, authBaseUrl = baseUrl } = this.options;
    const url = new URL(path, path.startsWith('/v1/auth/') ? authBaseUrl : baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {}))
      url.searchParams.set(key, value);
    const headers: Record<string, string> = {
      'x-client': this.options.client,
      accept: 'application/json',
      ...options.headers,
    };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (auth && this.#accessToken) headers.authorization = `Bearer ${this.#accessToken}`;
    return this.#fetch(url, {
      method,
      headers,
      credentials: 'include',
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
      ...(options.signal && { signal: options.signal }),
    });
  }

  async #parse<T>(response: Response): Promise<T> {
    if (response.ok) {
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    }
    const type = response.headers.get('content-type') ?? '';
    const problem =
      type.startsWith(PROBLEM_CONTENT_TYPE) || type.startsWith('application/json')
        ? ((await response.json().catch(() => null)) as Problem | null)
        : null;
    throw new ApiError(response.status, problem);
  }
}
