export function createAbortError(message = 'The operation was aborted.'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError',
  );
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

export function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export async function fetchJson<T>(
  url: string,
  noCache = false,
  signal?: AbortSignal,
): Promise<T> {
  throwIfAborted(signal);
  const init: RequestInit | undefined =
    noCache || signal
      ? {
          ...(noCache
            ? {
                cache: 'no-store' as const,
                headers: {
                  'Cache-Control': 'no-cache',
                  Pragma: 'no-cache',
                },
              }
            : {}),
          ...(signal ? { signal } : {}),
        }
      : undefined;
  const res = await fetch(url, init);
  let data: unknown = {};
  let jsonFailed = false;
  try {
    data = await res.json();
  } catch (err) {
    throwIfAborted(signal);
    if (isAbortError(err)) throw err;
    jsonFailed = true;
  }
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `請求失敗 (${res.status})`);
  }
  if (jsonFailed) {
    throw new Error('伺服器回應格式錯誤，請稍後再試');
  }
  return data as T;
}
