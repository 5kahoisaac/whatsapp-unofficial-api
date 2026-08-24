<script lang="ts">
  import {
    api,
    rawCall,
    type GatewayConfig,
    type SelfTestResult,
    type WebhookTestResult,
  } from '../lib/api';
  import { setParams, type Route } from '../lib/router';

  const { route }: { route: Route } = $props();

  let config = $state<GatewayConfig | null>(null);
  let selfTest = $state<SelfTestResult[] | null>(null);
  let webhookResult = $state<WebhookTestResult | null>(null);
  let running = $state<string | null>(null);
  let error = $state<string | null>(null);

  // The selected endpoint lives in the URL, so a call is a shareable link.
  const method = $derived(route.params.get('m') ?? 'GET');
  const endpoint = $derived(route.params.get('p') ?? '/health');

  let requestBody = $state('');
  let response = $state<{ status: number; durationMs: number; body: string } | null>(null);

  const PRESETS = [
    { method: 'GET', path: '/health', body: '' },
    { method: 'GET', path: '/session', body: '' },
    { method: 'GET', path: '/chats?limit=5', body: '' },
    { method: 'GET', path: '/contacts?limit=5', body: '' },
    { method: 'GET', path: '/diagnostics/config', body: '' },
    {
      method: 'POST',
      path: '/messages/send',
      body: JSON.stringify({ chatId: '5511999999999@c.us', content: 'hello' }, null, 2),
    },
  ];

  $effect(() => {
    void loadConfig();
  });

  async function loadConfig() {
    try {
      config = await api.config();
    } catch (cause) {
      error = (cause as Error).message;
    }
  }

  async function send() {
    running = 'call';
    error = null;
    try {
      response = await rawCall(method, endpoint, method === 'GET' ? undefined : requestBody || undefined);
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      running = null;
    }
  }

  async function runSelfTest() {
    running = 'self-test';
    error = null;
    try {
      selfTest = await api.selfTest();
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      running = null;
    }
  }

  async function runWebhookTest() {
    running = 'webhook';
    error = null;
    webhookResult = null;
    try {
      webhookResult = await api.webhookTest();
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      running = null;
    }
  }

  const statusClass = (status: number) =>
    status < 300
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
      : status < 500
        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
        : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300';
</script>

<div class="h-full overflow-y-auto p-6">
  <div class="mx-auto max-w-3xl space-y-5">
    <!-- Self test -->
    <section class="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h2 class="font-medium">API self-test</h2>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            Exercises every read endpoint. Read-only — nothing is sent to WhatsApp.
          </p>
        </div>
        <button
          onclick={runSelfTest}
          disabled={running !== null}
          class="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {running === 'self-test' ? 'Running…' : 'Run'}
        </button>
      </div>

      {#if selfTest}
        <ul class="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
          {#each selfTest as check (check.name)}
            <li class="flex items-center gap-3 py-2 text-sm">
              <span class={check.ok ? 'text-emerald-600' : 'text-red-600'}>{check.ok ? '✓' : '✕'}</span>
              <span class="font-medium">{check.name}</span>
              <span class="truncate text-slate-500 dark:text-slate-400">{check.detail}</span>
              <span class="ml-auto shrink-0 text-xs text-slate-400">{check.durationMs}ms</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Webhook -->
    <section class="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="font-medium">Webhook</h2>
          {#if config?.webhook.enabled}
            <p class="truncate text-sm text-slate-500 dark:text-slate-400">
              {config.webhook.url} · {config.webhook.signed ? 'signed' : 'unsigned'} ·
              {config.webhook.maxAttempts} attempts · {config.webhook.timeoutMs}ms timeout
            </p>
          {:else}
            <p class="text-sm text-slate-500 dark:text-slate-400">
              Not configured. Set <code>WEBHOOK_URL</code> in .env.
            </p>
          {/if}
        </div>
        <button
          onclick={runWebhookTest}
          disabled={running !== null || !config?.webhook.enabled}
          class="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {running === 'webhook' ? 'Sending…' : 'Send test'}
        </button>
      </div>

      {#if !config?.webhook.signed && config?.webhook.enabled}
        <p class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          No <code>WEBHOOK_SECRET</code> set — your receiver cannot verify that deliveries came from
          this gateway. Anyone who learns the URL can forge messages.
        </p>
      {/if}

      {#if webhookResult}
        <div class="mt-4 flex items-center gap-3 text-sm">
          <span class={webhookResult.delivered ? 'text-emerald-600' : 'text-red-600'}>
            {webhookResult.delivered ? '✓ delivered' : '✕ failed'}
          </span>
          {#if webhookResult.status}<span class="text-slate-500">HTTP {webhookResult.status}</span>{/if}
          <span class="text-xs text-slate-400">{webhookResult.durationMs}ms</span>
          {#if webhookResult.error}<span class="truncate text-red-600">{webhookResult.error}</span>{/if}
        </div>
      {/if}
    </section>

    <!-- Request runner -->
    <section class="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <h2 class="font-medium">Request runner</h2>
      <p class="text-sm text-slate-500 dark:text-slate-400">
        Calls the API with your dashboard session — no API key needed.
      </p>

      <div class="mt-3 flex flex-wrap gap-1.5">
        {#each PRESETS as preset (preset.method + preset.path)}
          <button
            onclick={() => {
              requestBody = preset.body;
              response = null;
              setParams({ m: preset.method, p: preset.path });
            }}
            class="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700"
          >
            {preset.method} {preset.path}
          </button>
        {/each}
      </div>

      <div class="mt-3 flex gap-2">
        <select
          value={method}
          onchange={(event) => setParams({ m: event.currentTarget.value })}
          class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          {#each ['GET', 'POST'] as verb (verb)}<option>{verb}</option>{/each}
        </select>
        <input
          value={endpoint}
          oninput={(event) => setParams({ p: event.currentTarget.value })}
          class="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
        />
        <button
          onclick={send}
          disabled={running !== null}
          class="rounded-lg bg-slate-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-900 disabled:opacity-50 dark:bg-slate-700"
        >
          {running === 'call' ? '…' : 'Send'}
        </button>
      </div>

      {#if method !== 'GET'}
        <textarea
          bind:value={requestBody}
          rows="5"
          placeholder="Request body (JSON)"
          class="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
        ></textarea>
      {/if}

      {#if response}
        <div class="mt-3">
          <div class="mb-1.5 flex items-center gap-2">
            <span class="rounded px-2 py-0.5 text-xs font-medium {statusClass(response.status)}">
              {response.status}
            </span>
            <span class="text-xs text-slate-400">{response.durationMs}ms</span>
          </div>
          <pre class="max-h-80 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100">{response.body}</pre>
        </div>
      {/if}
    </section>

    {#if error}
      <p class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300">{error}</p>
    {/if}

    <p class="text-center text-xs text-slate-400">
      Full OpenAPI reference at <a href="/docs" target="_blank" rel="noreferrer" class="underline">/docs</a>
    </p>
  </div>
</div>
