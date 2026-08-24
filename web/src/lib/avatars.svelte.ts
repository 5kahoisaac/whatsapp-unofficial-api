/**
 * Profile-picture cache.
 *
 * Each lookup costs a round trip into WhatsApp Web, and the same person appears
 * in the chat list, the conversation header, and beside every one of their
 * group messages. Resolving once and sharing keeps that to a single request —
 * and a null result is cached too, so a contact with no picture is not asked
 * for again on every render.
 */
class AvatarCache {
  #urls = $state<Record<string, string | null>>({});
  #inFlight = new Set<string>();

  urlFor(id: string | null | undefined): string | null {
    if (!id) return null;
    return this.#urls[id] ?? null;
  }

  async load(id: string): Promise<void> {
    if (id in this.#urls || this.#inFlight.has(id)) return;
    this.#inFlight.add(id);

    try {
      const response = await fetch(`/contacts/${encodeURIComponent(id)}/avatar`, {
        credentials: 'same-origin',
      });

      if (!response.ok) {
        this.#urls = { ...this.#urls, [id]: null };
        return;
      }

      const body = (await response.json()) as { data?: { url?: string | null } };
      this.#urls = { ...this.#urls, [id]: body.data?.url ?? null };
    } catch {
      // A missing picture is not an error worth surfacing.
      this.#urls = { ...this.#urls, [id]: null };
    } finally {
      this.#inFlight.delete(id);
    }
  }

  /** Drop a URL that failed to load — WhatsApp's CDN links expire. */
  forget(id: string | null | undefined): void {
    if (!id) return;
    this.#urls = { ...this.#urls, [id]: null };
  }
}

export const avatars = new AvatarCache();
