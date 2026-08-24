<script lang="ts">
  import { avatars } from './avatars.svelte';
  import { contactDirectory } from './contacts.svelte';

  /**
   * Profile picture with an initials fallback.
   *
   * URLs resolve through a shared cache, so the same person rendered in the
   * list and beside every one of their group messages costs one lookup.
   */
  interface Props {
    id: string | null | undefined;
    size?: number;
    isGroup?: boolean;
  }

  const { id, size = 44, isGroup = false }: Props = $props();

  const url = $derived(avatars.urlFor(id));
  const initials = $derived(contactDirectory.initialsFor(id));

  $effect(() => {
    if (id) void avatars.load(id);
  });
</script>

{#if url}
  <img
    src={url}
    alt=""
    class="shrink-0 rounded-full object-cover"
    style="width:{size}px;height:{size}px"
    onerror={() => avatars.forget(id)}
  />
{:else}
  <span
    class="flex shrink-0 items-center justify-center rounded-full bg-slate-300 font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300"
    style="width:{size}px;height:{size}px;font-size:{Math.round(size / 2.8)}px"
  >
    {isGroup ? '👥' : initials}
  </span>
{/if}
