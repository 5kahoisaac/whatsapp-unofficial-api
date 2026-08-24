<script lang="ts">
  import { api } from '../lib/api';

  const { chatId, onSent }: { chatId: string; onSent: () => void } = $props();

  /**
   * Drafts are kept per chat.
   *
   * A single shared box would carry half-typed text into whichever chat you
   * switch to next — one Enter away from sending it to the wrong person. Each
   * chat keeps its own draft instead, so switching away and back restores what
   * you were writing, and switching to a different chat starts empty.
   */
  const drafts = new Map<string, string>();

  let text = $state('');
  // Initialised empty and adopted in the effect below: reading a prop directly
  // into $state captures only its first value.
  let draftFor = $state('');

  $effect(() => {
    if (chatId === draftFor) return;

    // Park the outgoing chat's draft before adopting the incoming one.
    if (text) drafts.set(draftFor, text);
    else drafts.delete(draftFor);

    text = drafts.get(chatId) ?? '';
    draftFor = chatId;
  });
  let sending = $state(false);
  let error = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);

  let recorder = $state<MediaRecorder | null>(null);
  let recording = $state(false);

  /** Maps a MIME type to the content.type the send API expects. */
  function mediaKind(mimetype: string): 'image' | 'video' | 'audio' | 'document' {
    if (mimetype.startsWith('image/')) return 'image';
    if (mimetype.startsWith('video/')) return 'video';
    if (mimetype.startsWith('audio/')) return 'audio';
    return 'document';
  }

  /** Strips the `data:<mime>;base64,` prefix — the API wants raw base64. */
  function toBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(new Error('Could not read the file'));
      reader.readAsDataURL(blob);
    });
  }

  async function sendText() {
    if (!text.trim() || sending) return;
    sending = true;
    error = null;

    try {
      await api.sendText(chatId, text);
      text = '';
      drafts.delete(chatId);
      onSent();
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      sending = false;
    }
  }

  async function sendFile(file: File) {
    sending = true;
    error = null;

    try {
      await api.sendMedia(chatId, {
        type: mediaKind(file.type),
        base64: await toBase64(file),
        mimetype: file.type || 'application/octet-stream',
        filename: file.name,
        ...(text.trim() ? { caption: text } : {}),
      });
      text = '';
      drafts.delete(chatId);
      onSent();
    } catch (cause) {
      error = (cause as Error).message;
    } finally {
      sending = false;
      if (fileInput) fileInput.value = '';
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorder?.stop();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const instance = new MediaRecorder(stream);

      instance.ondataavailable = (event) => chunks.push(event.data);
      instance.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        recording = false;

        const blob = new Blob(chunks, { type: instance.mimeType });
        sending = true;
        try {
          // sendAudioAsVoice makes it arrive as a voice note (ptt), not a file.
          await api.sendMedia(
            chatId,
            {
              type: 'audio',
              base64: await toBase64(blob),
              mimetype: instance.mimeType,
              filename: 'voice-note.ogg',
            },
            true,
          );
          onSent();
        } catch (cause) {
          error = (cause as Error).message;
        } finally {
          sending = false;
        }
      };

      instance.start();
      recorder = instance;
      recording = true;
    } catch {
      error = 'Microphone unavailable. Recording needs HTTPS or localhost.';
    }
  }
</script>

<div class="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
  {#if error}
    <p class="mb-2 rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
      {error}
    </p>
  {/if}

  <div class="flex items-end gap-2">
    <input
      bind:this={fileInput}
      type="file"
      class="hidden"
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file) void sendFile(file);
      }}
    />

    <button
      onclick={() => fileInput?.click()}
      disabled={sending}
      title="Attach image, video or document"
      class="rounded-lg border border-slate-300 px-2.5 py-2 text-sm hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
    >
      📎
    </button>

    <button
      onclick={toggleRecording}
      disabled={sending}
      title={recording ? 'Stop and send' : 'Record a voice note'}
      class="rounded-lg border px-2.5 py-2 text-sm disabled:opacity-50
        {recording
        ? 'animate-pulse border-red-400 bg-red-50 text-red-700 dark:bg-red-950/40'
        : 'border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'}"
    >
      {recording ? '⏹' : '🎤'}
    </button>

    <textarea
      bind:value={text}
      rows="1"
      placeholder="Type a message…"
      onkeydown={(event) => {
        // Enter sends; Shift+Enter makes a new line.
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          void sendText();
        }
      }}
      class="max-h-32 min-h-9 flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950"
    ></textarea>

    <button
      onclick={sendText}
      disabled={sending || !text.trim()}
      class="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
    >
      {sending ? '…' : 'Send'}
    </button>
  </div>
</div>
