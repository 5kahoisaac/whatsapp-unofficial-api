import { api, type Contact } from './api';

/**
 * Contact directory, loaded once and shared.
 *
 * Group messages identify their sender by JID. Showing a raw
 * `85212345678@c.us` is useless to a human, so every surface resolves through
 * here. One fetch serves the whole app; a per-message lookup would mean
 * thousands of calls into WhatsApp Web.
 */
class ContactDirectory {
  #byId = $state<Record<string, string>>({});
  #loading = false;
  #loaded = false;

  /** Display name for a JID, falling back to a readable phone number. */
  nameFor(jid: string | null | undefined): string {
    if (!jid) return 'unknown';

    const known = this.#byId[jid];
    if (known) return known;

    // `85212345678@c.us` -> `+85212345678`; @lid ids are opaque, leave them be.
    const [user] = jid.split('@');
    return user && /^\d+$/.test(user) ? `+${user}` : jid;
  }

  /**
   * Stable colour per sender, so a group reads at a glance the way WhatsApp
   * does. Hashing the JID keeps the same person the same colour across
   * reloads without storing anything.
   */
  colorFor(jid: string | null | undefined): string {
    const palette = [
      'text-sky-400',
      'text-emerald-400',
      'text-amber-400',
      'text-rose-400',
      'text-violet-400',
      'text-teal-400',
      'text-orange-400',
      'text-fuchsia-400',
    ];

    if (!jid) return palette[0] as string;

    let hash = 0;
    for (let index = 0; index < jid.length; index += 1) {
      hash = (hash * 31 + jid.charCodeAt(index)) % 100_000;
    }
    return palette[hash % palette.length] as string;
  }

  /** Initials for an avatar bubble. */
  initialsFor(jid: string | null | undefined): string {
    const name = this.nameFor(jid);
    if (name.startsWith('+')) return name.slice(1, 3);

    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${(parts[0] as string).charAt(0)}${(parts[1] as string).charAt(0)}`.toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }

  async load(): Promise<void> {
    if (this.#loading || this.#loaded) return;
    this.#loading = true;

    try {
      const names: Record<string, string> = {};
      let offset = 0;

      // Paged, so a large address book does not arrive as one huge response.
      for (;;) {
        const page = await api.contacts(offset, 500);
        for (const contact of page.data as Contact[]) {
          const label = contact.name ?? contact.pushname ?? null;
          if (label) names[contact.id] = label;
        }

        offset += page.data.length;
        if (!page.hasMore || page.data.length === 0) break;
      }

      this.#byId = names;
      this.#loaded = true;
    } catch {
      // Names are cosmetic — a failure must not break the chat view.
    } finally {
      this.#loading = false;
    }
  }
}

export const contactDirectory = new ContactDirectory();
