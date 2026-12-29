/*
 * Outgoing message bubble — WhatsApp-style light green with black text.
 *
 * The colours below are written as CSS variables with the light value as the fallback, so the dark
 * theme can repaint them from one stylesheet (see whatsappTheme). They are applied through inline
 * `style`, which no stylesheet could otherwise override; a variable resolves from the cascade, so
 * this works without `!important` and without touching the bubble call sites.
 */
export const WHATSAPP_OUTGOING_MESSAGE_GRADIENT = 'var(--wa-bubble-out, #DCF8C6)';

export const WHATSAPP_OUTGOING_BUBBLE_CLASS = 'text-black border border-transparent';

export const WHATSAPP_OUTGOING_TEXT_COLOR = 'var(--wa-bubble-out-text, #000000)';

export const WHATSAPP_OUTGOING_VOICE_PLAYER_CLASS = 'bg-black/10';

/**
 * Incoming message bubble. Grey in light mode so it reads on a white sheet. The hook class lets the
 * dark theme paint WhatsApp's own incoming colour instead of the remapped panel background.
 */
export const WHATSAPP_INCOMING_BUBBLE_CLASS = 'wa-bubble-in bg-gray-100 text-gray-900';

/** Links inside outgoing bubbles. */
export const WHATSAPP_OUTGOING_LINK_COLOR = 'var(--wa-bubble-out-link, #1d4ed8)';

/** Double-check (read) receipt on outgoing bubbles — dark green. */
export const WHATSAPP_READ_RECEIPT_COLOR = 'var(--wa-receipt-read, #166534)';

/** Sent / delivered ticks — muted grey so they stay visible on the bubble. */
export const WHATSAPP_SENT_RECEIPT_COLOR = 'var(--wa-receipt-sent, #667781)';

/** Edit textarea inside an outgoing bubble. */
export const WHATSAPP_OUTGOING_EDIT_TEXTAREA_CLASS =
  'text-black placeholder-black/50';

/** Chat-area top header — frosted glass over the message thread. */
export const WHATSAPP_CHAT_HEADER_GLASS_CLASS =
  'wa-chrome-edge bg-white/50 backdrop-blur-xl supports-[backdrop-filter]:bg-white/35 border-b border-white/40 shadow-[0_8px_24px_rgba(15,23,42,0.06)]';

/** Message list pane — one step darker than the surrounding chrome. */
export const WHATSAPP_CHAT_THREAD_BG_CLASS = 'bg-gray-100';

/**
 * The contacts / conversations panel down the left of every WhatsApp surface.
 *
 * Shared so the three surfaces cannot drift apart: a client opened from the WhatsApp page and the
 * same client opened from their Interactions tab should put the list in the same place.
 *
 * Widens on larger screens rather than taking the space unconditionally — names and last-message
 * previews truncate badly at the narrow end, but on a laptop the chat thread needs the room more.
 */
export const WHATSAPP_CONTACT_PANEL_WIDTH_CLASS = 'w-96 2xl:w-[28rem]';

/**
 * Desktop left offset of the WhatsApp Leads chat sheet.
 * Icon rail (4.5rem) + list margin + list width + chat padding.
 */
export const WHATSAPP_LEADS_CHAT_SHEET_LEFT_CLASS =
  'w-[calc(4.5rem+0.75rem+24rem+0.75rem)] xl:w-[calc(4.5rem+1rem+24rem+1rem)] 2xl:w-[calc(4.5rem+1rem+28rem+1rem)]';

/**
 * Marks the structural edges of the icon rail and the contacts panel.
 *
 * Light mode keeps the hairline, which is what separates one white surface from the next. Dark mode
 * drops it: the rail, the panel and the message thread are already three different shades there, so
 * the border stops being a separator and reads as an outline drawn around the panel.
 */
export const WHATSAPP_PANEL_EDGE_CLASS = 'wa-panel-edge';

/** Desktop icon rail left of the contacts column. */
export const WHATSAPP_SIDE_RAIL_CLASS = 'wa-side-rail';

/** Grey pill close control on the WhatsApp full-screen overlay. */
export const WHATSAPP_SCREEN_CLOSE_BTN_CLASS = 'wa-screen-close-btn';

/** Card shell for the Chats / contacts column (list panel). */
export const WHATSAPP_CONTACTS_PANEL_CLASS = 'wa-contacts-panel';

/** Header and search strip above the conversation list. */
export const WHATSAPP_CONTACTS_CHROME_CLASS = 'wa-contacts-chrome';

/** Scrollable conversation list body. */
export const WHATSAPP_CONTACTS_LIST_CLASS = 'wa-contacts-list';

/** Search field above filter pills. */
export const WHATSAPP_CONTACTS_SEARCH_CLASS = 'wa-contacts-search';

export const WHATSAPP_CONTACTS_SCOPE_TRACK_CLASS = 'wa-contacts-scope-track';
export const WHATSAPP_CONTACTS_SCOPE_ACTIVE_CLASS = 'wa-contacts-scope-active';

export const WHATSAPP_CONTACTS_PILL_CLASS = 'wa-contacts-pill';
export const WHATSAPP_CONTACTS_PILL_ACTIVE_CLASS = 'wa-contacts-pill-active';

export const WHATSAPP_CONTACTS_ROW_CLASS = 'wa-contacts-row';
export const WHATSAPP_CONTACTS_ROW_SELECTED_CLASS = 'wa-contacts-row-selected';

/** Desktop chat column card (open thread). */
export const WHATSAPP_CHAT_SHEET_SHELL_CLASS = 'wa-chat-sheet-shell';

/** Empty-state / welcome column when no chat is selected. */
export const WHATSAPP_WELCOME_SHELL_CLASS = 'wa-welcome-shell';

/** Margin column behind the chat shell (transparent; page canvas shows through). */
export const WHATSAPP_THREAD_CANVAS_CLASS = 'wa-thread-canvas';

/** Scrollable message list inside the chat shell. */
export const WHATSAPP_CHAT_MESSAGES_PANE_CLASS = 'wa-chat-messages-pane';

/**
 * Marks a timestamp — conversation-list rows and the time inside a message bubble.
 *
 * Needed because the surrounding secondary text shares the same grey utilities, and timestamps are
 * the one piece that has to stay readable at a glance on a dark thread.
 */
export const WHATSAPP_TIMESTAMP_CLASS = 'wa-timestamp';

/**
 * Classes for a conversation-list timestamp. Callers add their own size.
 *
 * An unread thread turns the time green and bold to match its count badge, so the row reads as
 * unread from the timestamp column alone rather than only from the badge. The two states use
 * different hooks because the dark theme sends them to different colours, and a single element
 * carrying both would come down to stylesheet order.
 */
export function whatsAppTimestampClass(hasUnread: boolean): string {
  return hasUnread ? 'wa-timestamp-unread text-green-600 font-bold' : 'wa-timestamp text-gray-500';
}

/** Sent / delivered ticks inside a message bubble. */
export const WHATSAPP_RECEIPT_ICON_CLASS = 'w-[17px] h-[17px]';

/** The read receipt, a size up from the others so the double tick stays readable at a glance. */
export const WHATSAPP_READ_RECEIPT_ICON_CLASS = 'w-5 h-5';

/**
 * Incoming and outgoing bubbles share the same max width.
 * Cap against the chat column, which must have a real width — a shrink-wrapped
 * parent plus a percentage max-width makes short lines wrap too early.
 * Column layout keeps the timestamp on its own row at the bottom-right.
 */
export const WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS =
  'flex flex-col w-fit max-w-[min(100%,36rem)] box-border overflow-hidden';

export function whatsAppChatBubbleAlignClass(direction: 'in' | 'out'): string {
  return direction === 'out' ? 'self-end ml-auto' : 'self-start';
}

/**
 * Soft squircle with one tighter corner toward the speaker.
 * Outgoing pulls in the bottom-right (beside the sender photo); incoming pulls in the bottom-left.
 */
export function whatsAppBubbleShapeClass(direction: 'in' | 'out'): string {
  const shell =
    'rounded-[1.35rem] px-3.5 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.05)]';
  return direction === 'out'
    ? `${shell} rounded-br-[0.45rem]`
    : `${shell} rounded-bl-[0.45rem]`;
}

/** Time + ticks — always physical bottom-right, even when the message is RTL. */
export const WHATSAPP_CHAT_BUBBLE_META_CLASS =
  'wa-timestamp mt-1 ml-auto flex items-center justify-end gap-1 text-[12px] leading-none whitespace-nowrap opacity-70 shrink-0 [direction:ltr]';

/** Message body — block so Hebrew `dir`/`text-start` actually align the text. */
export const WHATSAPP_BUBBLE_TEXT_CLASS =
  'block max-w-full min-w-0 break-words whitespace-pre-wrap text-start [unicode-bidi:plaintext]';

/** Keep the line breaks WhatsApp stored, including literal `\\n`, `<br>`, and Unicode separators. */
export function preserveWhatsAppLineBreaks(text: string | null | undefined): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u2028|\u2029/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
}

export type WhatsAppMessageLinkStyle = 'default' | 'neon' | 'outgoing';

export function whatsAppMessageLinkColor(style: WhatsAppMessageLinkStyle): string {
  if (style === 'neon') return '#39ff14';
  if (style === 'outgoing') return WHATSAPP_OUTGOING_LINK_COLOR;
  return '#2563eb';
}

export function whatsAppMessageLinkFontWeight(style: WhatsAppMessageLinkStyle): number {
  return style === 'neon' ? 600 : 400;
}

/** WhatsApp *bold* markers — softer than font-black (900). */
export const WHATSAPP_MESSAGE_BOLD_FONT_WEIGHT = 600;

/** Composer: tools + textarea + send sit inside one input field. */
export const WHATSAPP_COMPOSER_FIELD_CLASS =
  'wa-composer-field flex items-end w-full min-w-0 rounded-full border border-gray-200/80 bg-[#fbfcfd] px-1.5 py-1 gap-1';

export const WHATSAPP_COMPOSER_TEXTAREA_CLASS =
  'textarea scrollbar-hide flex-1 min-w-0 resize-none overflow-hidden border-0 bg-transparent shadow-none focus:outline-none focus:border-0 focus:shadow-none px-1 py-2 min-h-0 h-auto leading-normal text-start [unicode-bidi:plaintext]';

export const WHATSAPP_COMPOSER_MIN_HEIGHT_PX = 40;
export const WHATSAPP_COMPOSER_MAX_HEIGHT_PX = 280;

const HEBREW_CHAR = /[\u0590-\u05FF]/;

export function whatsAppTextContainsHebrew(text: string): boolean {
  return HEBREW_CHAR.test(text || '');
}

export function whatsAppComposerDir(text: string): 'rtl' | 'ltr' | 'auto' {
  if (!text?.trim()) return 'auto';
  return whatsAppTextContainsHebrew(text) ? 'rtl' : 'ltr';
}

export function whatsAppComposerMaxHeightPx(selectedTemplate?: { params?: string } | null): number {
  if (selectedTemplate && selectedTemplate.params === '0') return 400;
  return WHATSAPP_COMPOSER_MAX_HEIGHT_PX;
}

export function growWhatsAppComposerTextarea(
  el: HTMLTextAreaElement | null,
  options?: { minPx?: number; maxPx?: number },
): void {
  if (!el) return;
  const minPx = options?.minPx ?? WHATSAPP_COMPOSER_MIN_HEIGHT_PX;
  const maxPx = options?.maxPx ?? WHATSAPP_COMPOSER_MAX_HEIGHT_PX;
  el.style.height = 'auto';
  const contentHeight = el.scrollHeight;
  const next = Math.min(Math.max(contentHeight, minPx), maxPx);
  el.style.height = `${next}px`;
  el.style.overflowY = contentHeight > maxPx ? 'auto' : 'hidden';
}

export const WHATSAPP_COMPOSER_TOOLS_BTN_CLASS =
  'inline-flex h-10 w-10 min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-gray-700 shadow-none hover:bg-black/5 disabled:opacity-50';

export const WHATSAPP_COMPOSER_SEND_BTN_CLASS =
  'btn btn-circle text-white shadow-md hover:shadow-lg transition-shadow disabled:opacity-50 flex-shrink-0';

export function whatsAppOutgoingMediaKind(file: { type?: string | null; name?: string | null }): {
  mediaType: 'image' | 'video' | 'audio' | 'document';
  voiceNote: boolean;
} {
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const voiceNote = type.includes('webm') || type.includes('opus') || type.includes('ogg')
    || name.endsWith('.ogg')
    || name.endsWith('.webm');
  if (type.startsWith('image/')) return { mediaType: 'image', voiceNote: false };
  if (type.startsWith('video/')) return { mediaType: 'video', voiceNote: false };
  if (type.startsWith('audio/') || voiceNote) return { mediaType: 'audio', voiceNote };
  return { mediaType: 'document', voiceNote: false };
}
