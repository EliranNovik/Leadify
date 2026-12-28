const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  extractCaseRefsFromSubject,
  contactHasEmail,
  shouldSkipExistingCase,
  looksLikeExistingCaseFollowUp,
  shouldSkipExistingCaseFollowUp,
} = require('./emailIntakeExistingCase');

describe('email intake existing case', () => {
  it('reads an existing file number from a reply subject', () => {
    assert.deepEqual(
      extractCaseRefsFromSubject('Re: German citizenship - Client Name 4967/1'),
      ['4967/1', '4967'],
    );
    assert.deepEqual(
      extractCaseRefsFromSubject('L209994/3 documents'),
      ['L209994/3', '209994/3'],
    );
  });

  it('matches a contact email stored in additional emails', () => {
    assert.equal(contactHasEmail({
      email: null,
      additional_emails: 'additional email: client@example.com',
    }, 'Client@example.com'), true);
    assert.equal(contactHasEmail({ email: 'other@example.com' }, 'client@example.com'), false);
  });

  it('skips the AI reply when the email belongs to an existing lead', () => {
    assert.equal(shouldSkipExistingCase({
      existingCase: { found: true, leadId: 43804 },
      session: {},
    }), true);
    assert.equal(shouldSkipExistingCase({
      existingCase: { found: true, leadId: 'lead-1' },
      session: { intake_created_lead_id: 'lead-1' },
    }), false);
    assert.equal(shouldSkipExistingCase({
      existingCase: { found: false },
      session: {},
    }), false);
  });

  it('treats an update request as an existing case even without a linked lead', () => {
    assert.equal(looksLikeExistingCaseFollowUp({
      subject: 'Re: German citizenship - Client 4967/1',
      body: 'Hello, we are still waiting for an update for more than two weeks. Please call me back.',
    }), true);
    assert.equal(looksLikeExistingCaseFollowUp({
      subject: 'Re: אזרחות גרמנית',
      body: 'שלום, אנחנו עדיין ממתינים לעדכון מעל שבועיים. התקשרתי למשרד ואף אחד לא חזר.',
    }), true);
    assert.equal(shouldSkipExistingCaseFollowUp({
      inbound: {
        subject: 'Question about my file',
        message: 'Can I get a status update on my lead?',
      },
      session: {},
    }), true);
  });

  it('still treats a first citizenship question as a new inquiry', () => {
    assert.equal(looksLikeExistingCaseFollowUp({
      subject: 'German citizenship question',
      body: 'My grandmother was born in Germany. Can you help with citizenship?',
    }), false);
  });
});
