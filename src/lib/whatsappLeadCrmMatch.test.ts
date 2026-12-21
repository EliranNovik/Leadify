import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  crmMatchIsConnected,
  filterWhatsAppLeadsWithoutCrmMatch,
  whatsAppCrmPhoneKey,
} from './whatsappLeadCrmMatch';

describe('whatsappLeadCrmMatch', () => {
  it('treats a lead, legacy lead, or contact as a CRM connection', () => {
    assert.equal(crmMatchIsConnected({ lead_id: 'abc', legacy_id: null, contact_id: null }), true);
    assert.equal(crmMatchIsConnected({ lead_id: null, legacy_id: 12, contact_id: null }), true);
    assert.equal(crmMatchIsConnected({ lead_id: null, legacy_id: null, contact_id: 9 }), true);
    assert.equal(crmMatchIsConnected({ lead_id: null, legacy_id: null, contact_id: null }), false);
  });

  it('keeps only phones that are not already on a CRM lead or contact', () => {
    const matches = new Map([
      [whatsAppCrmPhoneKey('972501112233'), { lead_id: 'lead-1', legacy_id: null, contact_id: 4 }],
    ]);
    const remaining = filterWhatsAppLeadsWithoutCrmMatch(
      [
        { phone_number: '972501112233', stored_phone_number: '0501112233' },
        { phone_number: '972509998887', stored_phone_number: '0509998887' },
      ],
      matches,
    );
    assert.deepEqual(
      remaining.map((row) => row.phone_number),
      ['972509998887'],
    );
  });
});
