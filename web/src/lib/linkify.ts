/**
 * Turn message text into safe HTML with clickable links.
 *
 * Message bodies are attacker-controlled: anyone who can message you can put
 * markup in one. Everything is HTML-escaped FIRST, then links are matched
 * against the escaped text, so no tag a sender writes can ever reach the DOM.
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPES[character] as string);
}

// Runs over already-escaped text, so `&amp;` in a query string stays intact.
const URL_PATTERN = /\b((?:https?:\/\/|www\.)[^\s<>"]+)/gi;

/** Trailing punctuation usually belongs to the sentence, not the URL. */
function trimTrailingPunctuation(url: string): { url: string; tail: string } {
  const match = /[.,;:!?)\]}]+$/.exec(url);
  if (!match) return { url, tail: '' };

  return { url: url.slice(0, match.index), tail: match[0] };
}

export function linkify(text: string): string {
  return escapeHtml(text).replace(URL_PATTERN, (match) => {
    const { url, tail } = trimTrailingPunctuation(match);
    const href = url.startsWith('www.') ? `https://${url}` : url;

    // noopener/noreferrer: without them the opened page can reach back through
    // window.opener and navigate this tab.
    return (
      `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow" ` +
      `class="underline underline-offset-2 hover:opacity-80">${url}</a>${tail}`
    );
  });
}

/** True when the text contains something worth linkifying. */
export function hasLink(text: string): boolean {
  URL_PATTERN.lastIndex = 0;
  return URL_PATTERN.test(text);
}
