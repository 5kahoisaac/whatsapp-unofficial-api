<script lang="ts">
  import VirtualList from '../lib/VirtualList.svelte';
  import { api, type Contact } from '../lib/api';
  import { navigate, setParams, type Route } from '../lib/router';

  const { route }: { route: Route } = $props();

  const PAGE_SIZE = 300;
  const ROW_HEIGHT = 57;

  let contacts = $state<Contact[]>([]);
  let loading = $state(true);
  let loadingMore = $state(false);
  let hasMore = $state(false);
  let total = $state(0);
  let error = $state<string | null>(null);

  const query = $derived(route.params.get('q') ?? '');
  const onlyMine = $derived(route.params.get('mine') === '1');

  const visible = $derived(
    contacts.filter((contact) => {
      if (onlyMine && !contact.isMyContact) return false;
      if (!query) return true;
      const haystack = `${contact.name ?? ''} ${contact.pushname ?? ''} ${contact.number ?? ''}`;
      return haystack.toLowerCase().includes(query.toLowerCase());
    }),
  );

  $effect(() => {
    void load();
  });

  /**
   * Groups live on the Chats page, so only people are kept here. Duplicate ids
   * crash a keyed list, and WhatsApp does return them.
   */
  function appendUnique(existing: Contact[], incoming: Contact[]): Contact[] {
    const seen = new Set(existing.map((contact) => contact.id));
    return [
      ...existing,
      ...incoming.filter(
        (contact) => !contact.isGroup && !seen.has(contact.id) && (seen.add(contact.id), true),
      ),
    ];
  }

  async function load() {
    try {
      const page = await api.contacts(0, PAGE_SIZE);
      contacts = appendUnique([], page.data);
      total = page.total;
      hasMore = page.hasMore;
      error = null;
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loading = false;
    }
  }

  /** Fired by the virtual list as the viewport nears the end of the loaded rows. */
  async function loadMore() {
    if (loadingMore || !hasMore) return;
    loadingMore = true;

    try {
      const page = await api.contacts(contacts.length, PAGE_SIZE);
      contacts = appendUnique(contacts, page.data);
      hasMore = page.hasMore;
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loadingMore = false;
    }
  }
</script>

<div class="flex h-full flex-col">
  <div class="flex items-center gap-2 border-b border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
    <input
      placeholder="Search contacts…"
      value={query}
      oninput={(event) => setParams({ q: event.currentTarget.value })}
      class="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
    />
    <label class="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-400">
      <input
        type="checkbox"
        checked={onlyMine}
        onchange={(event) => setParams({ mine: event.currentTarget.checked ? '1' : undefined })}
        class="rounded"
      />
      Saved only
    </label>
  </div>

  <div class="min-h-0 flex-1">
    {#if loading}
      <p class="p-4 text-sm text-slate-400">Loading contacts…</p>
    {:else if error}
      <p class="m-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">{error}</p>
    {:else if visible.length === 0}
      <p class="p-4 text-sm text-slate-400">No contacts match.</p>
    {:else}
      <!-- Windowed: only the rows in view are ever in the DOM, so a few
           thousand contacts cost the same as a screenful. -->
      <VirtualList items={visible} itemHeight={ROW_HEIGHT} key={(c) => c.id} onEndReached={loadMore}>
        {#snippet row(contact)}
          <div class="flex h-full items-center gap-3 border-b border-slate-100 px-4 dark:border-slate-800">
            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-sm dark:bg-slate-700">
              {(contact.name ?? contact.pushname ?? '?').charAt(0).toUpperCase()}
            </span>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium">{contact.name ?? contact.pushname ?? contact.number}</p>
              <p class="truncate text-xs text-slate-400">
                +{contact.number ?? '—'}
                {#if contact.isBlocked}<span class="text-red-500"> · blocked</span>{/if}
              </p>
            </div>
            <button
              onclick={() => navigate(`/chats/${encodeURIComponent(contact.id)}`)}
              class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Message
            </button>
          </div>
        {/snippet}
      </VirtualList>
    {/if}
  </div>

  <p class="border-t border-slate-200 px-4 py-1.5 text-xs text-slate-400 dark:border-slate-800">
    {visible.length} shown · {contacts.length} of {total} loaded{loadingMore ? ' · loading…' : ''}
  </p>
</div>
