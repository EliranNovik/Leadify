import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emailPlaygroundReplySubject, emailPlaygroundSubject } from './emailIntakePlayground';

describe('email intake playground', () => {
  it('keeps the first subject and prefixes later office replies', () => {
    assert.equal(emailPlaygroundSubject('German passport'), 'German passport');
    assert.equal(emailPlaygroundReplySubject('German passport'), 'Re: German passport');
    assert.equal(emailPlaygroundReplySubject('Re: German passport'), 'Re: German passport');
  });
});
