import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyZoomPasscodeToUrl,
  isZoomMeetingUrl,
  resolveMeetingLocationJoinLink,
  stripZoomPasscodeFromSelect,
} from './meetingLocationUtils';
import { resolveMeetingJoinLink } from './meetingJoinLink';

test('detects Zoom join URLs only', () => {
  assert.equal(isZoomMeetingUrl('https://us06web.zoom.us/j/6157144110'), true);
  assert.equal(isZoomMeetingUrl('https://zoom.us/j/1234567890'), true);
  assert.equal(isZoomMeetingUrl('https://teams.microsoft.com/l/meetup-join/19%3ameeting'), false);
  assert.equal(isZoomMeetingUrl('https://lawoffice.org.il/office'), false);
});

test('adds the Zoom passcode as pwd on a bare meeting URL', () => {
  assert.equal(
    applyZoomPasscodeToUrl('https://zoom.us/j/1234567890', 'FKgn9U'),
    'https://zoom.us/j/1234567890?pwd=FKgn9U',
  );
});

test('keeps Zoom encrypted pwd and appends the office passcode', () => {
  assert.equal(
    applyZoomPasscodeToUrl(
      'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
      'FKgn9U',
    ),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});

test('does not append the office passcode twice', () => {
  assert.equal(
    applyZoomPasscodeToUrl(
      'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
      'FKgn9U',
    ),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});

test('replaces only the appended office passcode when it changes', () => {
  assert.equal(
    applyZoomPasscodeToUrl(
      'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=oldCode',
      'FKgn9U',
    ),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});

test('does not change Teams or other links when a Zoom passcode is set', () => {
  const teams = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting';
  assert.equal(applyZoomPasscodeToUrl(teams, 'FKgn9U'), teams);
  assert.equal(applyZoomPasscodeToUrl('https://zoom.us/j/1234567890', ''), 'https://zoom.us/j/1234567890');
});

test('catalog join links pick up the Zoom passcode', () => {
  assert.equal(
    resolveMeetingLocationJoinLink({
      default_link: 'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
      zoom_passcode: 'FKgn9U',
    }),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});

test('catalog selects can drop zoom_passcode before the column exists', () => {
  assert.equal(
    stripZoomPasscodeFromSelect('id, name, default_link, zoom_passcode, address'),
    'id, name, default_link, address',
  );
});

test('invitation join links add the passcode even when the stored Zoom URL is missing pwd', () => {
  const link = resolveMeetingJoinLink(
    {
      link: 'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
      location: 12,
    },
    [
      {
        id: 12,
        name: 'Zoom Room',
        default_link: 'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
        zoom_passcode: 'FKgn9U',
      },
    ],
  );
  assert.equal(
    link,
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});

test('WhatsApp and email join links keep catalog Zoom pwd instead of a short stored link', () => {
  assert.equal(
    resolveMeetingLocationJoinLink(
      {
        default_link: 'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
        zoom_passcode: 'FKgn9U',
      },
      'https://zoom.us/j/6157144110',
    ),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
  assert.equal(
    resolveMeetingJoinLink(
      { link: 'https://zoom.us/j/6157144110?pwd=FKgn9U', location: 'Office Zoom 4' },
      [
        {
          id: 4,
          name: 'Office Zoom 4',
          default_link: 'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1',
          zoom_passcode: 'FKgn9U',
        },
      ],
    ),
    'https://us06web.zoom.us/j/6157144110?pwd=53MaEtasCqAfZAIBag9CHuFYCMuOZg.1?pwd=FKgn9U',
  );
});
