<script lang="ts">
  /**
   * Full-screen image viewer with zoom and pan, as WhatsApp's does.
   *
   * Scroll or the +/- buttons zoom; dragging pans once zoomed in; Escape or a
   * click on the backdrop closes. Zoom is applied as a transform so the browser
   * composites it rather than re-laying out the image on every step.
   */
  interface Props {
    src: string;
    alt?: string;
    filename?: string | null;
    onClose: () => void;
  }

  const { src, alt = 'image', filename = null, onClose }: Props = $props();

  const MIN_SCALE = 0.5;
  const MAX_SCALE = 8;

  let scale = $state(1);
  let offsetX = $state(0);
  let offsetY = $state(0);
  let dragging = $state(false);
  let dragStartX = 0;
  let dragStartY = 0;

  function clamp(value: number): number {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
  }

  function zoomBy(factor: number) {
    const next = clamp(scale * factor);
    // Recentre when returning to fit, or the image drifts off screen.
    if (next === 1) {
      offsetX = 0;
      offsetY = 0;
    }
    scale = next;
  }

  function reset() {
    scale = 1;
    offsetX = 0;
    offsetY = 0;
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15);
  }

  function onPointerDown(event: PointerEvent) {
    if (scale === 1) return;
    dragging = true;
    dragStartX = event.clientX - offsetX;
    dragStartY = event.clientY - offsetY;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    if (!dragging) return;
    offsetX = event.clientX - dragStartX;
    offsetY = event.clientY - dragStartY;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') onClose();
    if (event.key === '+' || event.key === '=') zoomBy(1.25);
    if (event.key === '-') zoomBy(1 / 1.25);
    if (event.key === '0') reset();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm"
  onclick={(event) => {
    // Only a click on the backdrop itself closes, not one on the image.
    if (event.target === event.currentTarget) onClose();
  }}
>
  <div class="flex items-center gap-2 p-3 text-white">
    <span class="truncate text-sm opacity-80">{filename ?? alt}</span>

    <div class="ml-auto flex items-center gap-1">
      <button onclick={() => zoomBy(1 / 1.25)} class="rounded-lg px-2.5 py-1 text-lg hover:bg-white/10" title="Zoom out (-)">
        −
      </button>
      <span class="w-14 text-center text-xs tabular-nums opacity-70">{Math.round(scale * 100)}%</span>
      <button onclick={() => zoomBy(1.25)} class="rounded-lg px-2.5 py-1 text-lg hover:bg-white/10" title="Zoom in (+)">
        +
      </button>
      <button onclick={reset} class="rounded-lg px-2.5 py-1 text-xs hover:bg-white/10" title="Reset (0)">Reset</button>
      <a href={src} download={filename ?? ''} class="rounded-lg px-2.5 py-1 text-xs hover:bg-white/10" title="Download">⤓</a>
      <button onclick={onClose} class="rounded-lg px-2.5 py-1 text-lg hover:bg-white/10" title="Close (Esc)">✕</button>
    </div>
  </div>

  <div
    class="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
    onwheel={onWheel}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={() => (dragging = false)}
    onpointercancel={() => (dragging = false)}
    style="cursor: {scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'default'}"
  >
    <img
      {src}
      {alt}
      draggable="false"
      class="max-h-full max-w-full select-none object-contain transition-transform duration-75"
      style="transform: translate({offsetX}px, {offsetY}px) scale({scale})"
    />
  </div>
</div>
