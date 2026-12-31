import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToDateKey,
  caseDeadlineTone,
  daysUntilDeadline,
  deadlineBellKey,
  formatDeadlineDayCount,
  formatDeadlineLabel,
  formatDeadlineTitle,
  handlerMatchesEmployee,
  normalizeDeadlineDate,
} from './caseDeadline';

describe('case deadline', () => {
  it('normalizes stored timestamps to a date key', () => {
    assert.equal(normalizeDeadlineDate('2027-01-08T00:00:00.000Z'), '2027-01-08');
    assert.equal(normalizeDeadlineDate(' --- '), '');
  });

  it('colours grey until 7 days, orange inside a week, red from tomorrow', () => {
    assert.equal(caseDeadlineTone(null), 'grey');
    assert.equal(caseDeadlineTone(8), 'grey');
    assert.equal(caseDeadlineTone(7), 'orange');
    assert.equal(caseDeadlineTone(2), 'orange');
    assert.equal(caseDeadlineTone(1), 'red');
    assert.equal(caseDeadlineTone(0), 'red');
    assert.equal(caseDeadlineTone(-3), 'red');
  });

  it('counts whole days between Jerusalem date keys', () => {
    assert.equal(daysUntilDeadline('2027-01-10', '2027-01-03'), 7);
    assert.equal(daysUntilDeadline('2027-01-04', '2027-01-03'), 1);
    assert.equal(daysUntilDeadline('2027-01-03', '2027-01-03'), 0);
    assert.equal(addDaysToDateKey('2027-01-31', 1), '2027-02-01');
  });

  it('labels overdue and upcoming deadlines', () => {
    assert.equal(formatDeadlineLabel(null, null), 'Set deadline');
    assert.equal(formatDeadlineTitle(5), 'Deadline approaching');
    assert.equal(formatDeadlineTitle(1), 'Deadline tomorrow');
    assert.equal(formatDeadlineTitle(0), 'Deadline today');
    assert.equal(formatDeadlineTitle(-2), 'Deadline missed');
    assert.equal(formatDeadlineDayCount(5), '5 days');
    assert.equal(formatDeadlineDayCount(1), '1 day');
    assert.equal(formatDeadlineDayCount(0), 'Today');
    assert.equal(formatDeadlineDayCount(-2), '2 days late');
    assert.match(formatDeadlineLabel('2027-01-03', 0), /Deadline today/);
    assert.match(formatDeadlineLabel('2027-01-04', 1), /Deadline tomorrow/);
    assert.match(formatDeadlineLabel('2027-01-01', -2), /Deadline missed/);
  });

  it('matches handler by id or display name', () => {
    assert.equal(handlerMatchesEmployee({ case_handler_id: 44 }, 44), true);
    assert.equal(
      handlerMatchesEmployee({ handler: 'Dana Cohen' }, 12, ['dana cohen']),
      true,
    );
    assert.equal(handlerMatchesEmployee({ handler: 'Dana Cohen' }, 12, ['other']), false);
    assert.equal(
      deadlineBellKey({ leadType: 'new', leadId: 'abc', deadline: '2027-01-08' }),
      'deadline_bell:new:abc:2027-01-08',
    );
  });
});
