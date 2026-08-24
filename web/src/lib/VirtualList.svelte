<script lang="ts" generics="T">
  /**
   * Fixed-height windowed list.
   *
   * Renders only the rows in view plus a small overscan, so 2,700 contacts cost
   * the same as 20. Rows must be a known uniform height — that is what lets a
   * scroll offset map to an index without measuring every row.
   */
  interface Props {
    items: T[];
    itemHeight: number;
    /** Rows kept above and below the viewport, to cover fast scrolling. */
    overscan?: number;
    key: (item: T) => string;
    row: import('svelte').Snippet<[T]>;
    /** Fires once when the viewport nears the end, for incremental loading. */
    onEndReached?: () => void;
  }

  const { items, itemHeight, overscan = 8, key, row, onEndReached }: Props = $props();

  let viewport = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let endFired = $state(false);

  const totalHeight = $derived(items.length * itemHeight);
  const start = $derived(Math.max(0, Math.floor(scrollTop / itemHeight) - overscan));
  const windowSize = $derived(Math.ceil(viewportHeight / itemHeight) + overscan * 2);
  const slice = $derived(items.slice(start, Math.min(items.length, start + windowSize)));

  // Track the pane's height so the window follows a resize.
  $effect(() => {
    const element = viewport;
    if (!element) return;

    viewportHeight = element.clientHeight;
    const observer = new ResizeObserver((entries) => {
      viewportHeight = entries[0]?.contentRect.height ?? viewportHeight;
    });
    observer.observe(element);

    return () => observer.disconnect();
  });

  function onScroll(event: Event) {
    const element = event.currentTarget as HTMLDivElement;
    scrollTop = element.scrollTop;

    const distanceToEnd = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearEnd = distanceToEnd < itemHeight * 10;

    // Latch, so one slow page load doesn't fire a burst of requests.
    if (nearEnd && !endFired) {
      endFired = true;
      onEndReached?.();
    } else if (!nearEnd && endFired) {
      endFired = false;
    }
  }
</script>

<div bind:this={viewport} onscroll={onScroll} class="h-full overflow-y-auto">
  <!-- Spacer carries the full scroll height; the window is absolutely placed. -->
  <div style="height:{totalHeight}px;position:relative">
    <div style="position:absolute;top:{start * itemHeight}px;left:0;right:0">
      {#each slice as item (key(item))}
        <div style="height:{itemHeight}px">{@render row(item)}</div>
      {/each}
    </div>
  </div>
</div>
