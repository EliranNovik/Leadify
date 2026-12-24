const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  jerusalemDateFromTimestamp,
  isSameDayClientMeeting,
  isAlertEmployee,
} = require('../services/sameDayMeetingAlertService');

describe('same-day meeting alerts', () => {
  it('treats a client meeting booked today for today as a same-day alert', () => {
    assert.equal(isSameDayClientMeeting({
      client_id: 'lead-1',
      meeting_date: '2026-12-23',
      created_at: '2026-12-23T10:15:00.000Z',
      status: 'scheduled',
    }, '2026-12-23'), true);
  });

  it('ignores meetings booked today for a later date', () => {
    assert.equal(isSameDayClientMeeting({
      client_id: 'lead-1',
      meeting_date: '2026-12-24',
      created_at: '2026-12-23T10:15:00.000Z',
      status: 'scheduled',
    }, '2026-12-23'), false);
  });

  it('ignores staff meetings and cancelled meetings', () => {
    assert.equal(isSameDayClientMeeting({
      meeting_date: '2026-12-23',
      created_at: '2026-12-23T10:15:00.000Z',
      status: 'scheduled',
    }, '2026-12-23'), false);
    assert.equal(isSameDayClientMeeting({
      legacy_lead_id: 12,
      meeting_date: '2026-12-23',
      created_at: '2026-12-23T10:15:00.000Z',
      status: 'canceled',
    }, '2026-12-23'), false);
  });

  it('reads the Jerusalem calendar day from a UTC timestamp', () => {
    assert.equal(jerusalemDateFromTimestamp('2026-12-22T22:30:00.000Z'), '2026-12-23');
  });

  it('shows the same-day alert to employees 1 and 3', () => {
    assert.equal(isAlertEmployee(1), true);
    assert.equal(isAlertEmployee(3), true);
    assert.equal(isAlertEmployee('3'), true);
    assert.equal(isAlertEmployee(2), false);
    assert.equal(isAlertEmployee(null), false);
  });
});
