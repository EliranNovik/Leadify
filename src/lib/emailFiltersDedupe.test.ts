import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeEmailsForSidepanel,
  dedupeTimelineEmailLikeRows,
} from './interactions/emailFilters';

describe('email timeline dedupe', () => {
  it('keeps a client inbound next to the office Re: reply from the same minute', () => {
    const sentAt = '2026-12-29T18:03:12.000Z';
    const inbound = {
      id: 'in-1',
      message_id: 'graph-in',
      subject: 'בדיקת זכאות ראשונית לאזרחות פולנית',
      sender_email: 'noa@example.com',
      direction: 'incoming',
      sent_at: sentAt,
      body_preview: 'שלום, אשמח לבדוק זכאות לאזרחות פולנית דרך סבא.',
    };
    const outbound = {
      id: 'out-1',
      message_id: 'graph-out',
      subject: 'Re: בדיקת זכאות ראשונית לאזרחות פולנית',
      sender_email: 'office@lawoffice.org.il',
      direction: 'outgoing',
      sent_at: '2026-12-29T18:03:40.000Z',
      body_html: '<p>תודה על הפנייה. המשרד שלנו אינו מטפל בסוג התיק הזה.</p>',
    };

    const sidepanel = dedupeEmailsForSidepanel([inbound, outbound]);
    assert.equal(sidepanel.length, 2);
    assert.deepEqual(
      sidepanel.map((row) => row.id).sort(),
      ['in-1', 'out-1'],
    );

    const timeline = dedupeTimelineEmailLikeRows([
      { ...inbound, kind: 'email' },
      { ...outbound, kind: 'email' },
    ]);
    assert.equal(timeline.filter((row) => row.kind === 'email').length, 2);
  });

  it('still collapses mailbox copies of the same send', () => {
    const sentAt = '2026-12-29T18:03:12.000Z';
    const copyA = {
      id: 'copy-a',
      message_id: 'graph-a',
      subject: 'Re: Polish citizenship',
      sender_email: 'office@lawoffice.org.il',
      direction: 'outgoing',
      sent_at: sentAt,
      body_preview: 'Thank you for writing in.',
    };
    const copyB = {
      id: 'copy-b',
      message_id: 'graph-b',
      subject: 'Re: Polish citizenship',
      sender_email: 'office@lawoffice.org.il',
      direction: 'incoming',
      sent_at: sentAt,
      body_html: '<p>Thank you for writing in. Here is the longer office copy.</p>',
    };

    const sidepanel = dedupeEmailsForSidepanel([copyA, copyB]);
    assert.equal(sidepanel.length, 1);
    assert.equal(sidepanel[0].id, 'copy-b');
  });
});
