const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldTransferSmallWithoutMeeting,
  smallWithoutMeetingTransferReply,
  smallWithoutMeetingRecipients,
  forwardSubject,
  SMALL_WITHOUT_MEETING_TO,
  SMALL_WITHOUT_MEETING_CC,
} = require('./emailIntakeSmallWithoutMeeting');

const categories = [
  { id: 105, name: 'Notarized translat', misc_maincategory: { name: 'Small without meetin' } },
  { id: 5, name: 'Left bef. 1933/Citiz', misc_maincategory: { name: 'Germany' } },
  { id: 103, name: 'Small claims', misc_maincategory: { name: 'Commer/Civil/Adm/Fam' } },
];

describe('email intake small without meeting', () => {
  it('transfers only a confident match under Small without meeting', () => {
    assert.equal(shouldTransferSmallWithoutMeeting({
      categories,
      categoryId: 105,
      classificationStatus: 'matched',
      confidence: 0.92,
    }), true);
    assert.equal(shouldTransferSmallWithoutMeeting({
      categories,
      categoryId: 5,
      classificationStatus: 'matched',
      confidence: 0.92,
    }), false);
    assert.equal(shouldTransferSmallWithoutMeeting({
      categories,
      categoryId: 103,
      classificationStatus: 'matched',
      confidence: 0.92,
    }), false);
    assert.equal(shouldTransferSmallWithoutMeeting({
      categories,
      categoryId: 105,
      classificationStatus: 'identifying',
      confidence: 0.92,
    }), false);
  });

  it('writes a transfer explanation and keeps the original inquiry', () => {
    const reply = smallWithoutMeetingTransferReply({
      language: 'en',
      clientName: 'Jane Cohen',
      subject: 'Need a notarized translation',
      senderEmail: 'jane@example.com',
      inboundText: 'Please translate my birth certificate.',
    });
    assert.match(reply, /Hello Jane Cohen/);
    assert.match(reply, /transferring this inquiry to a colleague who will handle the case/);
    assert.doesNotMatch(reply, /\?/);
    assert.doesNotMatch(reply, /meeting/i);
    assert.match(reply, /Please translate my birth certificate/);
    assert.equal(forwardSubject('Need a notarized translation'), 'Fwd: Need a notarized translation');
  });

  it('sends to the colleague and copies the client and Michael', () => {
    assert.equal(SMALL_WITHOUT_MEETING_TO, 'netalib@lawoffice.org.il');
    assert.equal(SMALL_WITHOUT_MEETING_CC, 'mdecker@lawoffice.org.il');
    assert.deepEqual(smallWithoutMeetingRecipients('jane@example.com'), {
      to: [SMALL_WITHOUT_MEETING_TO],
      cc: ['jane@example.com', SMALL_WITHOUT_MEETING_CC],
    });
  });

});
