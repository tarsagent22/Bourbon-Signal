// Per collection only. A dead host should not consume the remaining state
// budget one ZIP/store at a time. Explicit HTTP denials still use the durable
// retailer-specific incident ledger, independently of this counter.
export function groceryTransportGuard(state, roadblocks) {
  const failures = new Map();
  const stopped = new Set();
  return {
    stopped: host => stopped.has(host),
    observe(host, response) {
      if (stopped.has(host)) return;
      if (response.ok || response.status === 206 || Number(response.status) > 0) {
        failures.delete(host);
        return;
      }
      const count = (failures.get(host) || 0) + 1;
      failures.set(host, count);
      if (count < 3) return;
      stopped.add(host);
      roadblocks.push({
        state, source: 'Grocery inventory', url: 'https://' + host,
        status: 'transport_unavailable',
        error: 'Three consecutive requests to this host failed without an HTTP response.',
        nextRoute: 'Stop this host for this collection. Recheck on its next eligible run.',
      });
    },
  };
}
