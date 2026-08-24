<script lang="ts">
  import Avatar from '../lib/Avatar.svelte';
  import { api, type Chat, type Message } from '../lib/api';
  import { contactDirectory } from '../lib/contacts.svelte';

  /**
   * One row of the chat list: avatar, name, preview line, timestamp.
   *
   * The preview is fetched per row when the chat summary does not carry one.
   * WhatsApp's chat models often arrive without their message collection, and
   * fetching a preview for all few-hundred chats up front would be far too much
   * traffic — the list is windowed, so only rows actually on screen ask.
   */
  const { chat, active }: { chat: Chat; active: boolean } = $props();

  let fetched = $state<Message | null>(null);
  let tried = $state(false);

  const last = $derived(chat.lastMessage ?? fetched);

  $effect(() => {
    if (chat.lastMessage || fetched || tried) return;
    void pullPreview();
  });

  async function pullPreview() {
    tried = true;
    try {
      const page = await api.messages(chat.id, 0, 1);
      fetched = page.data[0] ?? null;
    } catch {
      // A preview is cosmetic — never let it break the list.
    }
  }

  /** Today shows a time, this week a weekday, older a date — as WhatsApp does. */
  function timeLabel(unixSeconds: number | null | undefined): string {
    if (!unixSeconds) return '';

    const date = new Date(unixSeconds * 1000);
    const now = new Date();
    const dayMs = 86_400_000;
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    if (date.getTime() >= startOfToday) {
      return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    if (date.getTime() >= startOfToday - dayMs) return 'Yesterday';
    if (date.getTime() >= startOfToday - dayMs * 6) {
      return date.toLocaleDateString([], { weekday: 'long' });
    }

    return date.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: '2-digit' });
  }

  /** Media messages carry their text in `caption`, not `body`. */
  function previewText(message: Message | Chat['lastMessage']): string {
    if (!message) return '';

    const text = message.body ?? ('caption' in message ? message.caption : null);
    if (text) return text;

    const labels: Record<string, string> = {
      image: '📷 Photo',
      video: '🎥 Video',
      ptt: '🎤 Voice message',
      audio: '🎵 Audio',
      document: '📄 Document',
      sticker: 'Sticker',
      location: '📍 Location',
      vcard: '👤 Contact',
      revoked: 'This message was deleted',
    };
    return labels[message.type] ?? `[${message.type}]`;
  }

  /** Who sent it: "You:" for us, the contact's name in a group, nothing in a 1:1. */
  const senderPrefix = $derived.by(() => {
    if (!last) return '';
    if (last.fromMe) return 'You: ';
    if (!chat.isGroup) return '';

    const author = 'author' in last ? last.author : null;
    return author ? `${contactDirectory.nameFor(author)}: ` : '';
  });

  /** WhatsApp's delivery ticks. Only our own messages carry them. */
  const ackMark = $derived.by(() => {
    if (!last?.fromMe) return null;

    const ack = 'ack' in last ? (last.ack ?? 0) : 0;
    if (ack >= 3) return { glyph: '✓✓', tone: 'text-sky-400' };
    if (ack === 2) return { glyph: '✓✓', tone: 'text-slate-400' };
    if (ack === 1) return { glyph: '✓', tone: 'text-slate-400' };
    return { glyph: '🕐', tone: 'text-slate-400' };
  });

  const displayName = $derived(chat.name ?? contactDirectory.nameFor(chat.id));
</script>

<div
  class="flex h-full w-full items-center gap-3 px-3 text-left transition
    {active ? 'bg-slate-200/70 dark:bg-slate-700/50' : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'}"
>
  <Avatar id={chat.id} isGroup={chat.isGroup} size={44} />

  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
    <span class="flex items-baseline gap-2">
      <span class="truncate text-[15px] font-semibold">{displayName}</span>
      <span class="ml-auto shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
        {timeLabel(last?.timestamp ?? chat.timestamp)}
      </span>
    </span>

    <span class="flex items-center gap-1">
      {#if ackMark}
        <span class="shrink-0 text-[11px] {ackMark.tone}">{ackMark.glyph}</span>
      {/if}
      <span class="truncate text-[13px] text-slate-500 dark:text-slate-400">
        {senderPrefix}{previewText(last)}
      </span>

      {#if chat.unreadCount > 0}
        <span class="ml-auto shrink-0 rounded-full bg-emerald-500 px-1.5 text-[11px] font-medium text-white">
          {chat.unreadCount}
        </span>
      {:else if chat.isPinned}
        <span class="ml-auto shrink-0 text-[11px] text-slate-400" title="Pinned">📌</span>
      {/if}
    </span>
  </span>
</div>
