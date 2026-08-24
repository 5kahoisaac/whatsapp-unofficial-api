<script lang="ts">
  import { untrack } from 'svelte';

  import { api, type Chat, type Message } from '../lib/api';
  import Avatar from '../lib/Avatar.svelte';
  import VirtualList from '../lib/VirtualList.svelte';
  import { contactDirectory } from '../lib/contacts.svelte';
  import { events } from '../lib/events.svelte';
  import { linkify } from '../lib/linkify';
  import { navigate, setParams, type Route } from '../lib/router';
  import ChatRow from './ChatRow.svelte';
  import Composer from './Composer.svelte';
  import MediaBubble from './MediaBubble.svelte';

  const { route }: { route: Route } = $props();

  const CHAT_PAGE_SIZE = 100;
  const CHAT_ROW_HEIGHT = 72;
  const MESSAGE_PAGE_SIZE = 50;

  let chats = $state<Chat[]>([]);
  let chatTotal = $state(0);
  let hasMoreChats = $state(false);
  let loadingMoreChats = $state(false);
  let hasOlderMessages = $state(false);
  let loadingOlder = $state(false);
  let messages = $state<Message[]>([]);
  let loadingChats = $state(true);
  let loadingMessages = $state(false);
  let error = $state<string | null>(null);

  // Route drives everything: #/chats/<id>?q=&type=  — filters live in the URL,
  // so any view is a shareable link and survives a reload.
  // A trailing slash or a blank segment means "no chat selected", not a chat
  // whose id is the empty string.
  const activeChatId = $derived(
    route.segments[1] ? decodeURIComponent(route.segments[1]).trim() || null : null,
  );
  const query = $derived(route.params.get('q') ?? '');
  const typeFilter = $derived((route.params.get('type') ?? 'all') as 'all' | 'private' | 'group');

  const visibleChats = $derived(
    chats.filter((chat) => {
      if (!query) return true;
      const haystack = `${chat.name ?? ''} ${chat.id}`.toLowerCase();
      return haystack.includes(query.toLowerCase());
    }),
  );

  const activeChat = $derived(chats.find((chat) => chat.id === activeChatId) ?? null);

  $effect(() => {
    void contactDirectory.load();
  });

  $effect(() => {
    void typeFilter;
    void loadChats();
  });

  $effect(() => {
    if (!activeChatId) {
      messages = [];
      return;
    }
    void loadMessages(activeChatId);
  });

  /**
   * Merge each live message into what is already on screen rather than
   * refetching. A refetch per message would hammer WhatsApp Web, which is the
   * traffic pattern that gets accounts flagged.
   */
  $effect(() => {
    void events.messageTick;
    const incoming = events.lastMessage;
    if (!incoming) return;

    // untrack: this effect writes `messages` and `chats`, so reading them
    // tracked would make it re-run its own output forever and lock the tab.
    untrack(() => {
      if (incoming.chatId === activeChatId && !messages.some((m) => m.id === incoming.id)) {
        messages = [...messages, incoming];
      }
      applyToChatList(incoming);
    });
  });

  /** Reflect delivery acks on our own messages without a refetch. */
  $effect(() => {
    const acks = events.acks;

    untrack(() => {
      let changed = false;
      const next = messages.map((message) => {
        const ack = acks[message.id];
        if (ack === undefined || ack === message.ack) return message;
        changed = true;
        return { ...message, ack };
      });

      // Only assign when something actually moved, or this effect feeds itself.
      if (changed) messages = next;
    });
  });

  function applyToChatList(incoming: Message) {
    const index = chats.findIndex((chat) => chat.id === incoming.chatId);

    const summary = {
      body: incoming.body ?? incoming.caption,
      type: incoming.type,
      timestamp: incoming.timestamp,
      fromMe: incoming.fromMe,
    };

    if (index === -1) {
      // A chat we have never seen — surface it at the top immediately.
      chats = [
        {
          id: incoming.chatId,
          name: null,
          isGroup: incoming.isGroup,
          unreadCount: incoming.fromMe ? 0 : 1,
          timestamp: incoming.timestamp,
          lastMessage: summary,
          participantCount: null,
        },
        ...chats,
      ];
      return;
    }

    const existing = chats[index] as Chat;
    const updated: Chat = {
      ...existing,
      timestamp: incoming.timestamp,
      lastMessage: summary,
      // Reading the open chat means it is not unread.
      unreadCount:
        incoming.fromMe || incoming.chatId === activeChatId ? 0 : existing.unreadCount + 1,
    };

    // Move it to the top, the way WhatsApp orders chats.
    chats = [updated, ...chats.filter((_, position) => position !== index)];
  }

  async function loadChats() {
    try {
      // The API returns only chats with real activity — WhatsApp keeps a Chat
      // model for every contact, and listing those made this look like an
      // address book rather than a conversation list.
      const page = await api.chats(typeFilter, 0, CHAT_PAGE_SIZE);
      // WhatsApp can return the same chat twice (an archived duplicate, or a
      // lid/c.us pair). A keyed list throws on duplicate keys, so dedupe here.
      chats = dedupeById(page.data);
      chatTotal = page.total;
      hasMoreChats = page.hasMore;
      error = null;
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loadingChats = false;
    }
  }

  /** Fired by the virtual list as the viewport nears the end of the loaded rows. */
  async function loadMoreChats() {
    if (loadingMoreChats || !hasMoreChats) return;
    loadingMoreChats = true;

    try {
      const page = await api.chats(typeFilter, chats.length, CHAT_PAGE_SIZE);
      chats = dedupeById([...chats, ...page.data]);
      hasMoreChats = page.hasMore;
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loadingMoreChats = false;
    }
  }

  async function loadMessages(chatId: string) {
    loadingMessages = true;
    try {
      const page = await api.messages(chatId, 0, MESSAGE_PAGE_SIZE);
      // The API returns newest-first; the transcript reads oldest-first.
      messages = dedupeById(page.data).reverse();
      hasOlderMessages = page.hasMore;
      error = null;

      // Open at the newest message, as a chat app does.
      requestAnimationFrame(() => {
        if (transcript) transcript.scrollTop = transcript.scrollHeight;
      });
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loadingMessages = false;
    }
  }

  /**
   * Page further back in history. Called when the transcript is scrolled to the
   * top, the way a chat app loads older messages.
   */
  async function loadOlderMessages() {
    if (loadingOlder || !hasOlderMessages || !activeChatId) return;
    loadingOlder = true;

    try {
      const page = await api.messages(activeChatId, messages.length, MESSAGE_PAGE_SIZE);
      // Older messages prepend; dedupe guards against overlap at the seam.
      messages = dedupeById([...page.data.slice().reverse(), ...messages]);
      hasOlderMessages = page.hasMore;
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      loadingOlder = false;
    }
  }

  let transcript = $state<HTMLDivElement | null>(null);

  /**
   * Load older history when the transcript is scrolled near the top, the way a
   * chat app does. The scroll position is anchored afterwards so prepending
   * does not yank the reader away from where they were.
   */
  async function onTranscriptScroll(event: Event) {
    const element = event.currentTarget as HTMLDivElement;
    // 300px of runway: at 120px a fast scroll reaches the top before the
    // request lands, so the load never appeared to trigger.
    if (element.scrollTop > 300 || loadingOlder || !hasOlderMessages) return;

    const heightBefore = element.scrollHeight;
    await loadOlderMessages();

    // Wait for the prepended rows to lay out, then restore the offset.
    requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight - heightBefore + element.scrollTop;
    });
  }

  /** Keep the first occurrence of each id, preserving order. */
  function dedupeById<T extends { id: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
  }

  function timeLabel(unixSeconds: number | null): string {
    if (!unixSeconds) return '';
    const date = new Date(unixSeconds * 1000);
    const isToday = new Date().toDateString() === date.toDateString();
    return isToday
      ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  /** Readable text for messages that carry no body — calls, system notices. */
  function systemLabel(message: Message): string {
    const labels: Record<string, string> = {
      call_log: '📞 Call',
      ciphertext: '🔒 Waiting for this message',
      e2e_notification: '🔒 Messages are end-to-end encrypted',
      notification: 'ℹ️ System notice',
      notification_template: 'ℹ️ System notice',
      gp2: '👥 Group was updated',
      revoked: '🚫 This message was deleted',
      protocol: 'ℹ️ System notice',
    };
    return labels[message.type] ?? `[${message.type}]`;
  }

  /**
   * WhatsApp repeats a document's filename in the message body, which would
   * render the name twice — once on the file card, once as text.
   */
  function isFilenameEcho(message: Message): boolean {
    const filename = message.media?.filename;
    if (!filename) return false;

    const text = (message.body ?? message.caption ?? '').trim();
    return text === filename.trim();
  }

  /** Media messages carry the caption in `caption`, not `body`. */
  function preview(message: Pick<Message, 'body' | 'type'> | null): string {
    if (!message) return '';
    if (message.body) return message.body;
    return `[${message.type}]`;
  }
</script>

<div class="flex h-full">
  <!-- Chat list -->
  <aside class="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
    <div class="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
      <input
        placeholder="Search chats…"
        value={query}
        oninput={(event) => setParams({ q: event.currentTarget.value })}
        class="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
      />
      <div class="flex gap-1">
        {#each ['all', 'private', 'group'] as option (option)}
          <button
            onclick={() => setParams({ type: option === 'all' ? undefined : option })}
            class="flex-1 rounded-md px-2 py-1 text-xs capitalize transition
              {typeFilter === option
              ? 'bg-emerald-600 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'}"
          >
            {option}
          </button>
        {/each}
      </div>
    </div>

    <div class="min-h-0 flex-1">
      {#if loadingChats}
        <p class="p-4 text-sm text-slate-400">Loading chats…</p>
      {:else if error}
        <div class="p-4 text-sm">
          <p class="text-red-600 dark:text-red-400">Could not load chats.</p>
          <p class="mt-1 text-xs text-slate-500">{error}</p>
          <button
            onclick={loadChats}
            class="mt-2 rounded-lg border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      {:else if chats.length === 0}
        <p class="p-4 text-sm text-slate-400">No chats loaded yet. WhatsApp Web syncs them lazily — try Reload.</p>
      {:else if visibleChats.length === 0}
        <p class="p-4 text-sm text-slate-400">No chats match “{query}”.</p>
      {:else}
        <!-- Windowed: only the rows in view are ever in the DOM. -->
        <VirtualList
          items={visibleChats}
          itemHeight={CHAT_ROW_HEIGHT}
          key={(chat) => chat.id}
          onEndReached={loadMoreChats}
        >
          {#snippet row(chat)}
            <button
              onclick={() => navigate(`/chats/${encodeURIComponent(chat.id)}`, { q: query, type: typeFilter === 'all' ? undefined : typeFilter })}
              class="block h-full w-full"
            >
              <ChatRow {chat} active={chat.id === activeChatId} />
            </button>
          {/snippet}
        </VirtualList>
      {/if}
    </div>

    <p class="border-t border-slate-200 px-3 py-1.5 text-[11px] text-slate-400 dark:border-slate-800">
      {visibleChats.length} shown · {chats.length} of {chatTotal} loaded{loadingMoreChats ? ' · loading…' : ''}
    </p>
  </aside>

  <!-- Conversation -->
  <section class="flex min-w-0 flex-1 flex-col">
    {#if !activeChatId}
      <div class="flex flex-1 items-center justify-center text-sm text-slate-400">
        Select a chat to view the conversation.
      </div>
    {:else}
      <header class="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div class="min-w-0">
          <p class="truncate text-sm font-medium">
            {activeChat?.name ?? contactDirectory.nameFor(activeChatId)}
          </p>
          <p class="truncate text-xs text-slate-400">
            {activeChatId}{#if activeChat?.participantCount} · {activeChat.participantCount} participants{/if}
          </p>
        </div>
      </header>

      <div
        bind:this={transcript}
        onscroll={onTranscriptScroll}
        class="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50 p-4 dark:bg-slate-950"
      >
        {#if loadingOlder}
          <p class="py-1 text-center text-xs text-slate-400">Loading older messages…</p>
        {:else if hasOlderMessages}
          <button
            onclick={loadOlderMessages}
            class="mx-auto block rounded-lg border border-slate-300 px-3 py-1 text-xs text-slate-500 hover:bg-white dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Load older messages
          </button>
        {/if}

        {#if loadingMessages && messages.length === 0}
          <p class="text-sm text-slate-400">Loading messages…</p>
        {:else if messages.length === 0}
          <p class="text-sm text-slate-400">No messages yet.</p>
        {/if}

        {#each messages as message (message.id)}
          <div class="flex items-end gap-2 {message.fromMe ? 'justify-end' : 'justify-start'}">
            {#if message.isGroup && !message.fromMe}
              <!-- Per-sender avatar, so a busy group is scannable. -->
              <span title={contactDirectory.nameFor(message.author)}>
                <Avatar id={message.author} size={28} />
              </span>
            {/if}

            <div
              class="max-w-lg rounded-2xl px-3 py-2 text-sm shadow-sm
                {message.fromMe
                ? 'bg-emerald-600 text-white'
                : 'bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100'}"
            >
              {#if message.isGroup && !message.fromMe}
                <!-- Name in a colour stable per sender, as WhatsApp does. -->
                <p class="mb-0.5 text-[13px] font-semibold {contactDirectory.colorFor(message.author)}">
                  {contactDirectory.nameFor(message.author)}
                </p>
              {/if}

              {#if message.hasMedia}
                <!-- Fetches its own bytes on first render if not already stored. -->
                <MediaBubble {message} />
              {/if}

              {#if !message.hasMedia && !message.body && !message.caption}
                <!-- Calls and system notices carry no text; without a label the
                     bubble renders empty and reads as a bug. -->
                <p class="text-[13px] italic opacity-70">{systemLabel(message)}</p>
              {/if}

              {#if (message.body || message.caption) && !isFilenameEcho(message)}
                <!-- linkify escapes the text before matching URLs, so nothing a
                     sender writes can inject markup here. -->
                <p class="whitespace-pre-wrap break-words">
                  {@html linkify(message.body ?? message.caption ?? '')}
                </p>
              {/if}

              <p class="mt-0.5 text-right text-[10px] opacity-60">{timeLabel(message.timestamp)}</p>
            </div>
          </div>
        {/each}
      </div>

      <Composer chatId={activeChatId} onSent={() => loadMessages(activeChatId)} />
    {/if}

    {#if error}
      <p class="border-t border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
        {error}
      </p>
    {/if}
  </section>
</div>
