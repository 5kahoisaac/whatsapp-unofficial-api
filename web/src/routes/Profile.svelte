<script lang="ts">
  import type { SessionState } from '../lib/api';

  const { session }: { session: SessionState | null } = $props();

  const rows = $derived([
    { label: 'Display name', value: session?.me?.pushname ?? '—' },
    { label: 'Phone', value: session?.me?.phone ? `+${session.me.phone}` : '—' },
    { label: 'WhatsApp ID', value: session?.me?.id ?? '—' },
    { label: 'Platform', value: session?.me?.platform ?? '—' },
    { label: 'Session ID', value: session?.sessionId ?? '—' },
    { label: 'Status', value: session?.status ?? '—' },
  ]);
</script>

<div class="h-full overflow-y-auto p-6">
  <div class="mx-auto max-w-2xl space-y-5">
    <div class="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div class="flex items-center gap-4">
        <span class="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-2xl dark:bg-emerald-950">
          {(session?.me?.pushname ?? '?').charAt(0).toUpperCase()}
        </span>
        <div class="min-w-0">
          <p class="truncate text-lg font-semibold">{session?.me?.pushname ?? 'Not linked'}</p>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {session?.me?.phone ? `+${session.me.phone}` : 'Link a device on the Session page'}
          </p>
        </div>
      </div>

      <dl class="mt-6 divide-y divide-slate-100 dark:divide-slate-800">
        {#each rows as row (row.label)}
          <div class="flex items-baseline justify-between gap-4 py-2.5">
            <dt class="text-sm text-slate-500 dark:text-slate-400">{row.label}</dt>
            <dd class="truncate font-mono text-sm">{row.value}</dd>
          </div>
        {/each}
      </dl>
    </div>

    <p class="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
      Unofficial reverse-engineered client. Using it violates WhatsApp's Terms of Service and the linked
      account can be banned. Personal, low-volume use only — never bulk or unsolicited messaging.
    </p>
  </div>
</div>
