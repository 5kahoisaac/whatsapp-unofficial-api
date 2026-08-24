<script lang="ts">
  import { api, type SessionState } from '../lib/api';
  import { events } from '../lib/events.svelte';

  const { session, onRefresh }: { session: SessionState | null; onRefresh: () => Promise<void> } = $props();

  let qrDataUrl = $state<string | null>(null);
  let error = $state<string | null>(null);

  // Fetch the QR when login is pending. The live stream pushes a new `qr` frame
  // whenever WhatsApp rotates it, so the interval is only a safety net.
  $effect(() => {
    void events.session?.qrAttempts;

    if (session?.status !== 'qr') {
      qrDataUrl = null;
      return;
    }

    void loadQr();
    const timer = setInterval(loadQr, 15_000);
    return () => clearInterval(timer);
  });

  async function loadQr() {
    try {
      qrDataUrl = (await api.qr()).dataUrl;
      error = null;
    } catch (cause) {
      qrDataUrl = null;
      error = (cause as Error).message;
    }
  }

  async function act(action: 'restart' | 'logout') {
    error = null;
    try {
      await (action === 'restart' ? api.restart() : api.logout());
      await onRefresh();
    } catch (cause) {
      error = (cause as Error).message;
    }
  }

  function uptime(seconds: number | null): string {
    if (seconds === null) return '—';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }
</script>

<div class="h-full overflow-y-auto p-6">
  <div class="mx-auto max-w-2xl space-y-5">
    {#if session?.status === 'ready'}
      <div class="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center gap-3">
          <span class="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-xl dark:bg-emerald-950">✓</span>
          <div>
            <p class="font-medium">{session.me?.pushname ?? 'Connected'}</p>
            <p class="text-sm text-slate-500 dark:text-slate-400">+{session.me?.phone ?? '—'}</p>
          </div>
        </div>

        <dl class="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
          <div><dt class="text-slate-500 dark:text-slate-400">Status</dt><dd class="font-medium">{session.status}</dd></div>
          <div><dt class="text-slate-500 dark:text-slate-400">Connected</dt><dd class="font-medium">{uptime(session.readyForSeconds)}</dd></div>
          <div><dt class="text-slate-500 dark:text-slate-400">Platform</dt><dd class="font-medium">{session.me?.platform ?? '—'}</dd></div>
        </dl>
      </div>
    {:else if session?.status === 'qr'}
      <div class="rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
        <h2 class="font-medium">Scan to link this device</h2>
        <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
          WhatsApp → Settings → Linked devices → Link a device
        </p>

        {#if qrDataUrl}
          <img src={qrDataUrl} alt="WhatsApp login QR code" class="mx-auto mt-5 h-64 w-64 rounded-xl bg-white p-2" />
        {:else}
          <div class="mx-auto mt-5 flex h-64 w-64 animate-pulse items-center justify-center rounded-xl bg-slate-100 text-sm text-slate-400 dark:bg-slate-800">
            waiting for QR…
          </div>
        {/if}

        <p class="mt-3 text-xs text-slate-400">Attempt {session.qrAttempts} · refreshes automatically</p>
      </div>
    {:else}
      <div class="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center gap-3">
          <!-- authenticated/loading are transient: show motion so the screen
               does not read as stuck while WhatsApp syncs. -->
          <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-sky-500"></span>
          <p class="font-medium capitalize">{session?.status ?? 'connecting'}</p>
        </div>
        <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {#if session?.lastError}
            {session.lastError}
          {:else if session?.status === 'authenticated' || session?.status === 'loading'}
            Signed in — WhatsApp is syncing your chats. This can take a minute on a large account.
          {:else}
            Waiting for the WhatsApp client…
          {/if}
        </p>
        {#if session && session.reconnectAttempts > 0}
          <p class="mt-2 text-xs text-slate-400">Reconnect attempt {session.reconnectAttempts}</p>
        {/if}
      </div>
    {/if}

    {#if error}
      <p class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">{error}</p>
    {/if}

    <div class="flex gap-2">
      <button
        onclick={() => act('restart')}
        class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        Restart browser
      </button>
      <button
        onclick={() => confirm('Destroy the session? The next start needs a new QR scan.') && act('logout')}
        class="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
      >
        Log out of WhatsApp
      </button>
    </div>
  </div>
</div>
