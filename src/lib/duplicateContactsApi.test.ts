import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isMasterLeadRow,
  matchingIdentityFields,
  normalizeDuplicateEmail,
  sameLeadId,
} from './duplicateContactsApi';

describe('duplicate contact matching', () => {
  it('ignores placeholder emails instead of treating them as the same person', () => {
    assert.equal(normalizeDuplicateEmail('---'), '');
    assert.equal(normalizeDuplicateEmail('n/a'), '');
    assert.deepEqual(
      matchingIdentityFields({ email: '---' }, { email: '---' }),
      [],
    );
  });

  it('matches emails case-insensitively and from additional_emails', () => {
    assert.equal(normalizeDuplicateEmail('  Foo@Bar.com '), 'foo@bar.com');
    assert.deepEqual(
      matchingIdentityFields(
        { email: 'Foo@Bar.com' },
        { email: 'foo@bar.com' },
      ),
      ['email'],
    );
    assert.deepEqual(
      matchingIdentityFields(
        { extraEmails: ['client@example.com'] },
        { email: 'CLIENT@example.com' },
      ),
      ['email'],
    );
  });

  it('matches dashed local phones against +972 and extra-zero numbers', () => {
    assert.ok(
      matchingIdentityFields(
        { phone: '054-7655190' },
        { phone: '+972547655190' },
      ).includes('phone'),
    );
    assert.ok(
      matchingIdentityFields(
        { phone: '0547655190' },
        { mobile: '+9720547655190' },
      ).includes('phone/mobile'),
    );
    assert.ok(
      matchingIdentityFields(
        { extraPhones: ['054-765-5190'] },
        { phone: '972547655190' },
      ).includes('phone'),
    );
  });

  it('treats legacy empty master_id as a master lead and compares ids loosely', () => {
    assert.equal(isMasterLeadRow({ master_id: null }), true);
    assert.equal(isMasterLeadRow({ master_id: '' }), true);
    assert.equal(isMasterLeadRow({ master_id: '  ' }), true);
    assert.equal(isMasterLeadRow({ master_id: 18422 }), false);
    assert.equal(sameLeadId(18422, '18422'), true);
    assert.equal(sameLeadId('abc', 'ABC'), false);
  });
});
