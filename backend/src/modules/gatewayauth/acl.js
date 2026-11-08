// ACL of the MQTT broker (same rules as infra/mosquitto/acl.example; used by the dev broker and unit-tested):
//   gateway <name>  publishes tele/<name>/...    subscribes cmnd/<name>/...
//   backend         subscribes tele/...          publishes nothing
// A principal is { kind: 'gateway' | 'backend', name }. Gateway names are [A-Za-z0-9_-]{1,64} (checked again here).
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

const isGateway = (p) => p?.kind === 'gateway' && typeof p.name === 'string' && NAME.test(p.name);

export function canPublish(principal, topic) {
  if (!isGateway(principal) || typeof topic !== 'string') return false;
  const prefix = `tele/${principal.name}/`;
  if (!topic.startsWith(prefix) || topic.length === prefix.length) return false;
  // a concrete topic: no wildcard, no empty or parent-path level
  return !/[+#]/.test(topic) && !topic.split('/').some((l) => l === '' || l === '..');
}

export function canSubscribe(principal, filter) {
  if (typeof filter !== 'string' || !filter) return false;
  if (principal?.kind === 'backend') return filter.startsWith('tele/') && filter.length > 5;
  if (!isGateway(principal)) return false;
  const prefix = `cmnd/${principal.name}/`;
  // the name level is literal; only what comes after it may use wildcards
  return filter.startsWith(prefix) && filter.length > prefix.length;
}
