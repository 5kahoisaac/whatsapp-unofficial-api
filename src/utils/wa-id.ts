/**
 * Read the serialized form of a WhatsApp id.
 *
 * whatsapp-web.js documents `id._serialized`, but WhatsApp's minified build
 * does not always produce that name — observed in the wild as `$1`:
 *
 *   { fromMe: true, remote: "…@lid", id: "3A08…", $1: "true_…@lid_3A08…" }
 *
 * Reading `_serialized` alone yields undefined for every message, which
 * silently breaks anything keyed on message id — media downloads especially.
 * Fall through the known shapes, then rebuild from the parts as a last resort.
 */
export interface WaIdLike {
  _serialized?: string;
  id?: string;
  remote?: string | { _serialized?: string };
  fromMe?: boolean;
  [key: string]: unknown;
}

export function serializedId(id: unknown): string {
  if (typeof id === 'string') return id;
  if (!id || typeof id !== 'object') return '';

  const candidate = id as WaIdLike;

  if (typeof candidate._serialized === 'string' && candidate._serialized) {
    return candidate._serialized;
  }

  // Minified alias. Match on shape rather than hardcoding a name that can
  // change again on WhatsApp's next build.
  for (const [key, value] of Object.entries(candidate)) {
    if (key === 'id' || key === 'remote' || key === 'fromMe') continue;
    if (typeof value === 'string' && value.includes('@') && value.includes('_')) {
      return value;
    }
  }

  // Rebuild: `<fromMe>_<remote>_<id>` is WhatsApp's own format.
  const remote =
    typeof candidate.remote === 'string' ? candidate.remote : (candidate.remote?._serialized ?? '');

  if (remote && candidate.id) {
    return `${candidate.fromMe ? 'true' : 'false'}_${remote}_${candidate.id}`;
  }

  return '';
}
