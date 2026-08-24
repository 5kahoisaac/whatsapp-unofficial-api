<script lang="ts">
  let password = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;

    try {
      const response = await fetch('/app/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ password }),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        error = body?.error ?? 'Sign in failed';
        return;
      }

      // The cookie is set; reloading makes the server hand back the dashboard.
      globalThis.location.href = '/app/';
    } catch {
      error = 'Could not reach the gateway';
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex min-h-full items-center justify-center p-6">
  <form
    onsubmit={submit}
    class="w-full max-w-sm space-y-5 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900"
  >
    <div class="space-y-1">
      <h1 class="text-xl font-semibold">WhatsApp Gateway</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400">Enter the master password to continue.</p>
    </div>

    <label class="block space-y-1.5">
      <span class="text-sm font-medium">Password</span>
      <input
        type="password"
        bind:value={password}
        autocomplete="current-password"
        required
        class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
      />
    </label>

    {#if error}
      <p class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">
        {error}
      </p>
    {/if}

    <button
      type="submit"
      disabled={busy || password.length === 0}
      class="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
    >
      {busy ? 'Signing in…' : 'Sign in'}
    </button>

    <p class="text-xs text-slate-400">
      Unofficial client. Violates WhatsApp Terms of Service — personal use only.
    </p>
  </form>
</div>
