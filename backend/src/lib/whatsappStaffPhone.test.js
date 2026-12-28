const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveHistoryCustomerPhone,
  isWabaOwnNumberChat,
  staffPhoneSetFromRows,
  isStaffWhatsAppPhone,
  pickStaffConversationContact,
  restrictMatchesForStaffPhone,
} = require('./whatsappStaffPhone');

test('history customer phone skips the WABA display number', () => {
  assert.equal(
    resolveHistoryCustomerPhone({
      threadId: '972547652074',
      from: '972547652074',
      to: '972546255753',
      displayPhone: '+972 54-765-2074',
      outbound: true,
    }),
    '972546255753',
  );
  assert.equal(
    resolveHistoryCustomerPhone({
      threadId: '972547652074',
      from: '972547652074',
      displayPhone: '972547652074',
      outbound: true,
    }),
    '',
  );
  assert.equal(isWabaOwnNumberChat('+972 54-765-2074', '972547652074'), true);
});

test('staff WABA numbers collapse to one CRM contact', () => {
  const staffPhones = staffPhoneSetFromRows([
    { display_phone_number: '+972 54-765-2074' },
  ]);
  assert.equal(isStaffWhatsAppPhone('0547652074', staffPhones), true);

  const contacts = [
    { id: 114637, name: 'Zachary Taschdjian', phone: '+17202330894', mobile: '+972547652074' },
    { id: 48725, name: 'call from din.co.il', phone: '+972547652074', mobile: null },
    { id: 138820, name: 'Michael Decker', phone: '+972547652074', mobile: null },
    { id: 229671, name: 'Fig Tree Tours Ltd ', phone: '+972547652074', mobile: '+972547652074' },
  ];
  assert.equal(pickStaffConversationContact(contacts, '972547652074').id, 138820);

  const restricted = restrictMatchesForStaffPhone({
    staffPhone: '972547652074',
    contacts,
    matchingContactIds: contacts.map((contact) => contact.id),
    matchingContactsWithLeads: [
      { contactId: 114637, contactLinks: [{ lead_id: 118895 }] },
      { contactId: 138820, contactLinks: [{ lead_id: 142891 }] },
    ],
    matchingLeads: [
      { type: 'legacy', data: { id: 118895 } },
      { type: 'legacy', data: { id: 142891 } },
    ],
  });
  assert.deepEqual(restricted.matchingContactIds, [138820]);
  assert.deepEqual(restricted.matchingLeads.map((lead) => lead.data.id), [142891]);
});
