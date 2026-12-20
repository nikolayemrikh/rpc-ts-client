import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { RpcError, createRpcClient } from './client';

type TTestMethods = {
  sayHello: (params: { name: string }) => Promise<string>;
  room: {
    join: (params: { roomId: string; username: string }) => Promise<{ members: string[] }>;
  };
};

const BASE_URL = 'https://api.example';

const fetchMock = vi.fn<typeof fetch>();

const respondWith = (status: number, body: string) => {
  fetchMock.mockResolvedValueOnce(new Response(body, { status, statusText: `status ${status}` }));
};

const lastRequest = () => {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  if (!call) throw new Error('fetch was not called');
  const [url, init] = call;
  return { url, init, body: JSON.parse(String(init?.body)) };
};

describe('createRpcClient', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('when a method is called', () => {
    test('posts the method path and params to /call', async () => {
      respondWith(200, JSON.stringify({ result: { members: ['alice'] } }));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await rpc.room.join({ roomId: 'r1', username: 'bob' });

      const { url, init, body } = lastRequest();
      expect(url).toBe(`${BASE_URL}/call`);
      expect(init?.method).toBe('POST');
      expect(body).toEqual({ method: 'room.join', params: [{ roomId: 'r1', username: 'bob' }] });
    });

    test('resolves with the result from the server', async () => {
      respondWith(200, JSON.stringify({ result: 'Hello, alice' }));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await expect(rpc.sayHello({ name: 'alice' })).resolves.toBe('Hello, alice');
    });

    test('resolves with a falsy result as is', async () => {
      respondWith(200, JSON.stringify({ result: null }));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await expect(rpc.sayHello({ name: 'alice' })).resolves.toBeNull();
    });

    test('does not log to the console', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      respondWith(200, JSON.stringify({ result: 'ok' }));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await rpc.room.join({ roomId: 'r1', username: 'bob' });

      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });
  });

  describe('when request params are given', () => {
    test('keeps custom headers and options while sending JSON', async () => {
      respondWith(200, JSON.stringify({ result: 'ok' }));
      const rpc = createRpcClient<TTestMethods>(BASE_URL, {
        credentials: 'include',
        keepalive: true,
        headers: { Authorization: 'Bearer token' },
      });

      await rpc.sayHello({ name: 'alice' });

      const { init } = lastRequest();
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer token');
      expect(headers.get('Content-Type')).toBe('application/json');
      expect(init?.credentials).toBe('include');
      expect(init?.keepalive).toBe(true);
    });
  });

  describe('when the server reports an error', () => {
    test.each([
      [400, { error: 'Invalid params' }, 'Invalid params'],
      [404, { error: 'Method not found' }, 'Method not found'],
    ])('rejects with RpcError for %i', async (status, body, message) => {
      respondWith(status, JSON.stringify(body));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      const error = await rpc.sayHello({ name: 'alice' }).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(RpcError);
      expect(error).toMatchObject({ method: 'sayHello', status, serverMessage: message });
    });

    test('rejects with RpcError when the response is not JSON', async () => {
      respondWith(502, '<html>Bad Gateway</html>');
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await expect(rpc.sayHello({ name: 'alice' })).rejects.toMatchObject({ status: 502 });
    });

    test('rejects with RpcError when a successful response has no result', async () => {
      respondWith(200, JSON.stringify({}));
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await expect(rpc.sayHello({ name: 'alice' })).rejects.toBeInstanceOf(RpcError);
    });
  });

  describe('when the network fails', () => {
    test('rejects with the original fetch error', async () => {
      const networkError = new TypeError('Failed to fetch');
      fetchMock.mockRejectedValueOnce(networkError);
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      await expect(rpc.sayHello({ name: 'alice' })).rejects.toBe(networkError);
    });
  });

  describe('when the client itself is treated as a value', () => {
    test('awaiting it resolves immediately without a request', async () => {
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      const awaited = await Promise.resolve(rpc);

      expect(awaited).toBe(rpc);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('inspecting it the way loggers and error reporters do does not call the server', () => {
      const rpc = createRpcClient<TTestMethods>(BASE_URL);

      expect(`${rpc.room}`).toBeTypeOf('string');
      expect(JSON.stringify({ client: rpc.room })).toBeTypeOf('string');
      expect(Reflect.get(rpc.room, '__isVue')).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('returning it from an async function does not call the server', async () => {
      const makeClient = async () => createRpcClient<TTestMethods>(BASE_URL);

      const rpc = await makeClient();

      expect(typeof rpc.sayHello).toBe('function');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
