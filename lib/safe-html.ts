import sanitizeHtml from 'sanitize-html';

const PLAIN_VALUE = [/^[^()\\]+$/];
const STYLE_PROPERTIES = [
  'color', 'background', 'background-color', 'text-align', 'font-size', 'font-weight', 'font-style',
  'text-decoration', 'line-height', 'list-style', 'list-style-type', 'margin', 'margin-top', 'margin-bottom',
  'margin-left', 'margin-right', 'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'width', 'max-width', 'height', 'max-height', 'border', 'border-radius', 'border-collapse', 'display', 'gap',
  'white-space', 'vertical-align',
];

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    'img', 'iframe', 'details', 'summary', 'del', 'ins', 'video', 'audio', 'source', 'picture',
  ],
  allowedAttributes: {
    '*': ['class', 'id', 'style', 'title', 'lang', 'dir', 'align', 'role', 'aria-label', 'aria-hidden'],
    a: ['href', 'name', 'target', 'rel', 'download'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    iframe: ['src', 'width', 'height', 'title', 'allow', 'allowfullscreen', 'frameborder', 'loading'],
    video: ['src', 'controls', 'poster', 'width', 'height', 'preload', 'playsinline', 'muted', 'loop'],
    audio: ['src', 'controls', 'preload', 'loop'],
    source: ['src', 'type', 'srcset', 'media'],
    ol: ['start', 'type', 'reversed'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan', 'scope'],
  },
  allowedStyles: { '*': Object.fromEntries(STYLE_PROPERTIES.map((name) => [name, PLAIN_VALUE])) },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowedIframeHostnames: [
    'www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com', 'docs.google.com', 'drive.google.com',
    'calendar.google.com',
  ],
  allowIframeRelativeUrls: true,
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener noreferrer' } : attribs,
    }),
  },
};

/** Course text is written by lecturers and shown to students as HTML, so scripts and event handlers are removed. */
export function safeHtml(html: unknown): string {
  return typeof html === 'string' && html ? sanitizeHtml(html, OPTIONS) : '';
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Links and media in a course may point to a website or to this site, never to `javascript:` and the like. */
export function safeUrl(url: unknown): string {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value) return '';
  try {
    return /^https?:$/.test(new URL(value, 'https://roleflip.invalid').protocol) ? value : '';
  } catch {
    return '';
  }
}