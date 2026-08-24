<script lang="ts">
  import Lightbox from '../lib/Lightbox.svelte';
  import { api, type Media, type Message } from '../lib/api';

  /**
   * Renders a message's media, fetching it on first render when it is not yet
   * on disk.
   *
   * History endpoints deliberately do not download media — pulling megabytes
   * while rendering a page of history would be slow and hammers WhatsApp Web.
   * Instead each bubble asks for its own bytes once it is actually shown, so
   * only media you look at is ever fetched.
   */
  const { message }: { message: Message } = $props();

  // `fetched` holds what we pulled ourselves; otherwise fall through to what
  // the message already carried. Seeding $state from a prop would freeze it at
  // the first value and leave the bubble stale when the message updates.
  let fetched = $state<Media | null>(null);
  let fetching = $state(false);
  let failed = $state(false);
  let zoomed = $state(false);

  const media = $derived(fetched ?? message.media);

  // A synthesized id (chatId:timestamp:index) has no message to fetch.
  const fetchable = $derived(Boolean(message.id) && !message.id.includes(':'));

  const isSticker = $derived(message.type === 'sticker');
  const isImage = $derived(!isSticker && Boolean(media?.mimetype?.startsWith('image/')));
  const isAudio = $derived(Boolean(media?.mimetype?.startsWith('audio/')));
  const isVideo = $derived(Boolean(media?.mimetype?.startsWith('video/')));

  $effect(() => {
    if (media?.url || fetching || failed || !message.hasMedia || !fetchable) return;
    void pull();
  });

  async function pull() {
    fetching = true;
    try {
      const fresh = await api.message(message.id, true);
      fetched = fresh.media;
      if (!fresh.media?.url) failed = true;
    } catch {
      failed = true;
    } finally {
      fetching = false;
    }
  }

  /** Human-readable size for the file card. */
  function formatSize(bytes: number | null): string {
    if (!bytes) return '';

    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
  }

  function iconFor(mimetype: string | null): string {
    if (!mimetype) return '📎';
    if (mimetype.includes('pdf')) return '📕';
    if (mimetype.includes('sheet') || mimetype.includes('excel') || mimetype.includes('csv')) return '📊';
    if (mimetype.includes('word') || mimetype.includes('document')) return '📄';
    if (mimetype.includes('zip') || mimetype.includes('compressed')) return '🗜️';
    return '📎';
  }
</script>

{#if media?.url}
  {#if isSticker}
    <!-- Stickers are transparent: no bubble chrome behind them. -->
    <img src={media.url} alt="sticker" class="mb-1 h-32 w-32 object-contain" />
  {:else if isImage}
    <button
      onclick={() => (zoomed = true)}
      class="mb-1 block cursor-zoom-in overflow-hidden rounded-lg"
      title="Click to zoom"
    >
      <img src={media.url} alt={message.caption ?? 'image'} class="max-h-64 rounded-lg" />
    </button>
  {:else if isAudio}
    <!-- Voice notes (ptt) and plain audio both play here. -->
    <audio controls src={media.url} class="mb-1 w-56"></audio>
  {:else if isVideo}
    <!-- svelte-ignore a11y_media_has_caption — inbound WhatsApp video has no track -->
    <video controls src={media.url} class="mb-1 max-h-64 rounded-lg"></video>
  {:else}
    <!-- Files open in a new tab; the arrow saves instead. -->
    <span class="mb-1 flex items-center gap-2 rounded-lg bg-black/10 p-2 dark:bg-white/10">
      <span class="text-xl">{iconFor(media.mimetype)}</span>
      <a
        href={media.url}
        target="_blank"
        rel="noopener noreferrer"
        class="min-w-0 flex-1 leading-tight hover:opacity-80"
      >
        <span class="block truncate text-[13px] font-medium underline underline-offset-2">
          {media.filename ?? 'file'}
        </span>
        <span class="block text-[11px] opacity-70">
          {formatSize(media.size)}{media.mimetype ? ` · ${media.mimetype.split(';')[0]}` : ''}
        </span>
      </a>
      <a
        href={media.url}
        download={media.filename ?? ''}
        class="shrink-0 px-1 text-sm hover:opacity-70"
        title="Download"
      >
        ⤓
      </a>
    </span>
  {/if}
{:else if fetching}
  <p class="mb-1 animate-pulse text-xs italic opacity-70">downloading {message.type}…</p>
{:else if failed}
  <p class="mb-1 text-xs italic opacity-70">
    [{message.type} unavailable{media?.skippedReason ? ` · ${media.skippedReason}` : ''}]
  </p>
{:else}
  <p class="mb-1 text-xs italic opacity-70">[{message.type}]</p>
{/if}

{#if zoomed && media?.url}
  <Lightbox
    src={media.url}
    alt={message.caption ?? 'image'}
    filename={media.filename}
    onClose={() => (zoomed = false)}
  />
{/if}
