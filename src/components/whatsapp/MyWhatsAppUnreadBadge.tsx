import React from 'react';
import { formatWhatsAppUnreadBadge } from '../../lib/whatsappMyUnread';

type MyWhatsAppUnreadBadgeProps = {
  count: number;
  overlay?: boolean;
  className?: string;
};

export default function MyWhatsAppUnreadBadge({
  count,
  overlay = false,
  className = '',
}: MyWhatsAppUnreadBadgeProps) {
  if (count <= 0) return null;
  const label = formatWhatsAppUnreadBadge(count);
  const aria = `${count} unread WhatsApp ${count === 1 ? 'message' : 'messages'}`;
  if (overlay) {
    return (
      <span
        className={`absolute -right-0.5 -top-0.5 z-30 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-[#25D366] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white dark:ring-base-100 ${className}`}
        aria-label={aria}
      >
        {label}
      </span>
    );
  }
  return (
    <span
      className={`ml-auto inline-flex h-5 min-w-[1.25rem] shrink-0 items-center justify-center rounded-full bg-[#25D366] px-1.5 text-[10px] font-bold leading-none text-white ${className}`}
      aria-label={aria}
    >
      {label}
    </span>
  );
}
