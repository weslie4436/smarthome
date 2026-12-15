// 真實資料來源：經隧道打家裡服務。介面與 mock-home.js 相同。

export function createVaultHome(origin, key) {
  async function call(path, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    try {
      const res = await fetch(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'X-Home-Key': key, 'Content-Type': 'application/json' } : { 'X-Home-Key': key },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: ctl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || `家裡回應錯誤（${res.status}）`);
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (e) {
      if (e.status) throw e;
      if (e.name === 'AbortError') throw new Error('家裡回應太慢，請再試一次');
      throw new Error('連不到家裡');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    label: '家裡',
    live: true,
    load: () => call('/api/home'),
    async send(id, change) {
      return (await call('/api/send', { id, change })).device;
    },
    runScene: (id) => call('/api/scene', { id }),
  };
}
