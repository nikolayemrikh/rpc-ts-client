export type TMethod = (...args: never[]) => Promise<unknown>;

export interface IMethods {
  [key: string]: TMethod | IMethods;
}

export class RpcError extends Error {
  constructor(
    readonly method: string,
    readonly status: number,
    readonly serverMessage: string
  ) {
    super(`RPC ${method} failed with ${status}: ${serverMessage}`);
    this.name = 'RpcError';
  }
}

const NOT_A_METHOD = new Set([
  'then',
  'catch',
  'finally',
  'toJSON',
  'valueOf',
  'constructor',
  '$$typeof',
  '__isVue',
  '_isVue',
]);

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const hasKey = <K extends string>(value: unknown, key: K): value is Record<K, unknown> =>
  typeof value === 'object' && value !== null && key in value;

const getErrorMessage = (body: unknown, response: Response): string =>
  hasKey(body, 'error') && typeof body.error === 'string' ? body.error : response.statusText;

export const createRpcClient = <T extends object>(baseUrl: string, requestParams: RequestInit = {}): T => {
  const call = async (method: string, params: unknown[]): Promise<unknown> => {
    const headers = new Headers(requestParams.headers);
    headers.set('Content-Type', 'application/json');

    const response = await fetch(`${baseUrl}/call`, {
      ...requestParams,
      method: 'POST',
      headers,
      body: JSON.stringify({ method, params }),
    });
    const body = await readJson(response);

    if (!response.ok || !hasKey(body, 'result')) {
      throw new RpcError(method, response.status, getErrorMessage(body, response));
    }
    return body.result;
  };

  const createProxy = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, prop) => {
        if (prop === 'toString') return () => `RpcClient(${path.join('.')})`;
        if (typeof prop !== 'string' || NOT_A_METHOD.has(prop)) return undefined;
        return createProxy([...path, prop]);
      },
      apply: (_target, _thisArg, args: unknown[]) => call(path.join('.'), args),
    });

  return createProxy([]) as T;
};
