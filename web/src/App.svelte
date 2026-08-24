<script lang="ts">
  import { api, type SessionState } from './lib/api';
  import { events } from './lib/events.svelte';
  import { currentRoute, navigate, onRouteChange, type Route } from './lib/router';
  import ApiConsole from './routes/ApiConsole.svelte';
  import Chats from './routes/Chats.svelte';
  import Contacts from './routes/Contacts.svelte';
  import Profile from './routes/Profile.svelte';
  import Session from './routes/Session.svelte';

  let route = $state<Route>(currentRoute());
  let fetchedSession = $state<SessionState | null>(null);

  let fetchedAt = $state(0);

  /**
   * Whichever source spoke most recently wins.
   *
   * Preferring the socket unconditionally pinned the UI to the last frame it
   * happened to catch: miss the `ready` frame (socket still connecting, or
   * dropped) and the screen sat on "authenticated" forever while the polled
   * state already said ready.
   */
  const session = $derived(
    events.sessionAt >= fetchedAt ? (events.session ?? fetchedSession) : (fetchedSession ?? events.session),
  );

  $effect(() => {
    const stopRouter = onRouteChange((next) => (route = next));
    events.connect();

    void refreshSession();
    // Poll briskly until the client is ready — those states are transient and
    // are exactly when a missed frame is most visible — then back off.
    let poll = setInterval(refreshSession, 3_000);
    const settle = setInterval(() => {
      if (session?.status !== 'ready') return;
      clearInterval(poll);
      clearInterval(settle);
      poll = setInterval(refreshSession, 30_000);
    }, 3_000);

    return () => {
      stopRouter();
      events.disconnect();
      clearInterval(poll);
      clearInterval(settle);
    };
  });

  async function refreshSession() {
    try {
      fetchedSession = await api.session();
      fetchedAt = Date.now();
    } catch {
      // Transient — the status bar keeps the last known state.
    }
  }

  const isReady = $derived(session?.status === 'ready');
  const page = $derived(route.segments[0] ?? (isReady ? 'chats' : 'session'));

  const NAV = [
    { id: 'chats', label: 'Chats', icon: '💬' },
    { id: 'contacts', label: 'Contacts', icon: '👥' },
    { id: 'profile', label: 'Profile', icon: '👤' },
    { id: 'session', label: 'Session', icon: '🔌' },
    { id: 'api', label: 'API', icon: '🧪' },
  ];

  const STATUS_STYLES: Record<string, string> = {
    ready: 'bg-emerald-500',
    qr: 'bg-amber-500',
    loading: 'bg-sky-500',
    authenticated: 'bg-sky-500',
    initializing: 'bg-slate-400',
  };

  async function signOut() {
    await api.dashboardLogout();
    globalThis.location.href = '/app/';
  }
</script>

<div class="flex h-full flex-col">
  <header
    class="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900"
  >
    <span class="font-semibold">WhatsApp Gateway</span>

    <span class="mr-auto flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
      <span class="h-2 w-2 rounded-full {STATUS_STYLES[session?.status ?? ''] ?? 'bg-red-500'}"></span>
      {session?.status ?? 'connecting'}
      {#if session?.me?.pushname}· {session.me.pushname}{/if}
    </span>

    <span
      title="Live event stream: {events.connection}"
      class="text-xs {events.connection === 'open' ? 'text-emerald-600' : 'text-amber-600'}"
    >
      {events.connection === 'open' ? '● live' : '○ reconnecting'}
    </span>

    <button
      onclick={signOut}
      class="rounded-lg px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
    >
      Sign out
    </button>
  </header>

  <div class="flex min-h-0 flex-1">
    <nav class="w-16 shrink-0 border-r border-slate-200 bg-white py-3 sm:w-44 dark:border-slate-800 dark:bg-slate-900">
      {#each NAV as item (item.id)}
        <button
          onclick={() => navigate(`/${item.id}`)}
          class="flex w-full items-center gap-3 px-4 py-2.5 text-sm transition
            {page === item.id
            ? 'bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
            : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800'}"
        >
          <span>{item.icon}</span>
          <span class="hidden sm:inline">{item.label}</span>
        </button>
      {/each}
    </nav>

    <main class="min-w-0 flex-1 overflow-hidden">
      {#if !isReady && page !== 'session' && page !== 'api'}
        <!-- Every feature needs a live WhatsApp session; send people to it. -->
        <Session {session} onRefresh={refreshSession} />
      {:else if page === 'chats'}
        <Chats {route} />
      {:else if page === 'contacts'}
        <Contacts {route} />
      {:else if page === 'api'}
        <ApiConsole {route} />
      {:else if page === 'profile'}
        <Profile {session} />
      {:else}
        <Session {session} onRefresh={refreshSession} />
      {/if}
    </main>
  </div>
</div>
