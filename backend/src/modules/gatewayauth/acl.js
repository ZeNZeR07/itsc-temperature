// ACL of the MQTT broker (same rules as infra/mosquitto/acl.example; used by the dev broker and unit-tested):
//   gateway <name>  publishes tele/<name>/... and stat/<name>/... (Tasmota's replies to commands)   subscribes cmnd/<name>/...
//   backend         subscribes tele/... and stat/...   publishes cmnd/<gateway>/<Command> (t14: remote gateway settings)
// A principal is { kind: 'gateway' | 'backend', name }. Gateway names are [A-Za-z0-9_-]{1,64} (checked again here).
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

const isGateway = (p) => p?.kind === 'gateway' && typeof p.name === 'string' && NAME.test(p.name);

// a concrete topic: no wildcard, no empty or parent-path level
const concrete = (topic) => !/[+#]/.test(topic) && !topic.split('/').some((l) => l === '' || l === '..');

export function canPublish(principal, topic) {
  if (typeof topic !== 'string') return false;
  if (principal?.kind === 'backend') {
    // cmnd/<gateway name>/<Command>: exactly three levels, a valid gateway name, a command name
    const m = /^cmnd\/([^/]+)\/([A-Za-z0-9_]+)$/.exec(topic);
    return Boolean(m && NAME.test(m[1]));
  }
  if (!isGateway(principal)) return false;
  for (const root of ['tele', 'stat']) {
    const prefix = `${root}/${principal.name}/`;
    if (topic.startsWith(prefix) && topic.length > prefix.length) return concrete(topic);
  }
  return false;
}

export function canSubscribe(principal, filter) {
  if (typeof filter !== 'string' || !filter) return false;
  if (principal?.kind === 'backend') return (filter.startsWith('tele/') && filter.length > 5) || (filter.startsWith('stat/') && filter.length > 5);
  if (!isGateway(principal)) return false;
  const prefix = `cmnd/${principal.name}/`;
  // the name level is literal; only what comes after it may use wildcards
  return filter.startsWith(prefix) && filter.length > prefix.length;
}
