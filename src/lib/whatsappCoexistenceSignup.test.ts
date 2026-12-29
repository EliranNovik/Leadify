import test from 'node:test';
import assert from 'node:assert/strict';

import {
  employeeLineCanComposeInCrm,
  historySyncKind,
  isEmbeddedSignupFinished,
  metaConfigIdForConnectionMode,
  metaSignupExtras,
  metaSignupReadyToSave,
  readSignupPayload,
  syncModalStartedAt,
  syncModalTimedOut,
  WHATSAPP_SYNC_MODAL_MAX_MS,
  type SignupInfo,
} from './whatsappCoexistenceSignup';

test('does not treat a pending history status as an active chat sync', () => {
  assert.equal(historySyncKind('pending'), 'pending');
  assert.equal(historySyncKind('syncing 40%'), 'syncing');
  assert.equal(historySyncKind('complete'), 'done');
  assert.equal(historySyncKind('crm_only'), 'done');
});

test('uses different Meta signup extras for CRM-only vs coexistence', () => {
  assert.equal(metaSignupExtras('coexistence').featureType, 'whatsapp_business_app_onboarding');
  assert.equal(metaSignupExtras('cloud_api').featureType, undefined);
  assert.equal(metaConfigIdForConnectionMode('cloud_api', 'coex', 'cloud'), 'cloud');
  assert.equal(metaConfigIdForConnectionMode('cloud_api', 'coex', ''), 'coex');
  assert.equal(employeeLineCanComposeInCrm('cloud_api'), true);
  assert.equal(employeeLineCanComposeInCrm('coexistence'), false);
});

test('stops the sync modal after the max wait, using the connect time', () => {
  const connectedAt = '2026-12-28T12:24:30.000Z';
  const startedAt = syncModalStartedAt(connectedAt, Date.parse('2026-12-28T12:30:00.000Z'));
  assert.equal(startedAt, Date.parse(connectedAt));
  assert.equal(syncModalTimedOut(startedAt, startedAt + WHATSAPP_SYNC_MODAL_MAX_MS - 1), false);
  assert.equal(syncModalTimedOut(startedAt, startedAt + WHATSAPP_SYNC_MODAL_MAX_MS), true);
});

test('waits for the Meta finish event before saving the connection', () => {
  assert.equal(isEmbeddedSignupFinished('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'), true);
  assert.equal(metaSignupReadyToSave('oauth-code', { finished: false }), false);
  assert.equal(metaSignupReadyToSave('oauth-code', {
    finished: true,
    waba_id: 'waba',
    phone_number_id: 'phone',
  }), true);
});

test('reads the coexistence finish payload from Meta', () => {
  const signup: SignupInfo = {};
  readSignupPayload({
    origin: 'https://www.facebook.com',
    data: {
      type: 'WA_EMBEDDED_SIGNUP',
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
      data: { phone_number_id: '123', waba_id: '456', business_id: '789' },
    },
  }, signup);
  assert.equal(signup.finished, true);
  assert.equal(signup.phone_number_id, '123');
  assert.equal(signup.waba_id, '456');
});
