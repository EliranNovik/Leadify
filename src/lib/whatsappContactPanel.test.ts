import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCompanyLineConversationMessage,
  clientMatchesCompanyLineConversations,
  collapseWhatsAppContactClients,
  collectWhatsAppPanelIdentity,
  emptyCompanyLineConversationKeys,
  expandWhatsAppPanelClients,
  whatsAppPanelsNeedCollapse,
  resolveWhatsAppContactTitle,
  usableWhatsAppProfileName,
  whatsAppContactGroupKey,
} from './whatsappContactPanel';

describe('whatsappContactPanel', () => {
  it('prefers the WhatsApp profile name, then the CRM contact name', () => {
    assert.equal(
      resolveWhatsAppContactTitle({
        whatsappName: 'Dana WhatsApp',
        crmContactName: 'Dana CRM',
        phone: '972501112233',
      }),
      'Dana WhatsApp',
    );
    assert.equal(
      resolveWhatsAppContactTitle({
        whatsappName: '',
        crmContactName: 'Dana CRM',
        phone: '972501112233',
      }),
      'Dana CRM',
    );
    assert.equal(usableWhatsAppProfileName('+972 50-111-2233', '972501112233'), '');
  });

  it('groups a lead and its contact that share a WhatsApp number', () => {
    const collapsed = collapseWhatsAppContactClients(
      [
        {
          id: 'lead-1',
          name: 'Lead Name',
          lead_number: 'L1',
          phone: '0501112233',
          lastMessageAt: '2026-12-21T10:00:00.000Z',
          unreadCount: 1,
        },
        {
          id: 'contact_9',
          name: 'Contact Name',
          lead_number: 'L1',
          lead_id: 'lead-1',
          contact_id: 9,
          isContact: true,
          phone: '972501112233',
          lastMessageAt: '2026-12-21T11:00:00.000Z',
          unreadCount: 2,
        },
      ],
      {
        whatsappNamesByPhone: { '972501112233': 'WhatsApp Dana' },
        whatsappNamesByContactId: {},
        crmContactNames: { 9: 'Contact Name' },
        leadNames: { 'lead-1': 'Lead Name' },
        legacyNames: {},
        leadContactIds: { 'lead-1': 9 },
        legacyContactIds: {},
      },
    );

    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].id, 'contact_9');
    assert.equal(collapsed[0].name, 'WhatsApp Dana');
    assert.equal(collapsed[0].unreadCount, 2);
    assert.equal(collapsed[0].connectedContacts?.[0]?.name, 'Contact Name');
    assert.equal(whatsAppContactGroupKey(collapsed[0]), 'p:972501112233');
  });

  it('groups a contact whose phone is --- with the same mobile number', () => {
    const collapsed = collapseWhatsAppContactClients(
      [
        {
          id: 'contact_213472',
          name: 'יעל עמר',
          contact_id: 213472,
          isContact: true,
          phone: '+972506223896',
          mobile: '+972506223896',
        },
        {
          id: 'contact_214768',
          name: 'יעל עמר',
          contact_id: 214768,
          isContact: true,
          phone: '---',
          mobile: '+972506223896',
        },
        {
          id: 'legacy_217851',
          name: 'יעל עמר',
          lead_type: 'legacy',
          phone: '',
          mobile: '',
        },
      ],
      {
        whatsappNamesByPhone: {},
        whatsappNamesByContactId: {},
        crmContactNames: { 213472: 'יעל עמר', 214768: 'יעל עמר' },
        leadNames: {},
        legacyNames: { 217851: 'יעל עמר' },
        leadContactIds: {},
        legacyContactIds: { 217851: 214768 },
        phonesByContactId: { 214768: '+972506223896' },
      },
    );
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].displayPhone, '+972 50-622-3896');
    assert.equal(whatsAppContactGroupKey(collapsed[0]), 'p:972506223896');
    assert.equal(
      whatsAppPanelsNeedCollapse([
        {
          id: 'contact_213472',
          contact_id: 213472,
          isContact: true,
          phone: '+972506223896',
          panelCollapsed: true,
        },
        {
          id: 'contact_214768',
          contact_id: 214768,
          isContact: true,
          phone: '---',
          mobile: '+972506223896',
          panelCollapsed: true,
        },
      ]),
      true,
    );
  });

  it('treats grouped lead and contact ids as already on the sidebar', () => {
    const identity = collectWhatsAppPanelIdentity([
      {
        id: 'contact_9',
        isContact: true,
        contact_id: 9,
        phone: '0501112233',
        groupedMembers: [
          { id: 'contact_9', isContact: true, contact_id: 9, phone: '0501112233' },
          { id: 'lead-1', lead_id: 'lead-1', phone: '0501112233' },
        ],
      },
    ]);
    assert.equal(identity.contactIds.has(9), true);
    assert.equal(identity.leadIds.has('lead-1'), true);
    assert.equal(identity.phones.has('972501112233'), true);
  });

  it('does not copy a grouped unread total onto every expanded member', () => {
    const collapsed = collapseWhatsAppContactClients(
      [
        {
          id: 'lead-1',
          name: 'Lead Name',
          lead_number: 'L1',
          phone: '0501112233',
          lastMessageAt: '2026-12-21T10:00:00.000Z',
          unreadCount: 1,
        },
        {
          id: 'contact_9',
          name: 'Contact Name',
          lead_number: 'L1',
          lead_id: 'lead-1',
          contact_id: 9,
          isContact: true,
          phone: '972501112233',
          lastMessageAt: '2026-12-21T11:00:00.000Z',
          unreadCount: 2,
        },
      ],
      {
        whatsappNamesByPhone: { '972501112233': 'WhatsApp Dana' },
        whatsappNamesByContactId: {},
        crmContactNames: { 9: 'Contact Name' },
        leadNames: { 'lead-1': 'Lead Name' },
        legacyNames: {},
        leadContactIds: { 'lead-1': 9 },
        legacyContactIds: {},
      },
    );
    const expanded = expandWhatsAppPanelClients(collapsed);
    assert.equal(expanded.length, 2);
    assert.equal(expanded.every((row) => row.unreadCount == null), true);
    assert.equal(expanded.every((row) => row.lastMessageAt == null), true);
  });

  it('keeps company-line and crossed-over contacts, and drops other WABA-only contacts', () => {
    const keys = emptyCompanyLineConversationKeys();
    addCompanyLineConversationMessage(keys, {
      phone_number: '972501112233',
      contact_id: 9,
      lead_id: 'lead-1',
      business_phone_number_id: null,
    });
    addCompanyLineConversationMessage(keys, {
      phone_number: '447700900123',
      contact_id: 11,
      business_phone_number_id: '601141436409556',
    });

    assert.equal(
      clientMatchesCompanyLineConversations(
        { id: 'contact_9', contact_id: 9, phone: '0501112233' },
        keys,
      ),
      true,
    );
    assert.equal(
      clientMatchesCompanyLineConversations(
        {
          id: 'contact_9',
          contact_id: 9,
          phone: '0501112233',
          groupedMembers: [{ id: 'lead-1', lead_id: 'lead-1', phone: '0501112233' }],
        },
        keys,
      ),
      true,
    );
    assert.equal(
      clientMatchesCompanyLineConversations(
        { id: 'contact_11', contact_id: 11, phone: '447700900123' },
        keys,
      ),
      false,
    );
  });
});
