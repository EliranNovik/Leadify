import test from 'node:test';
import assert from 'node:assert/strict';
import { whatsAppOutgoingMediaKind } from './whatsappOutgoingMessageStyle';

test('classifies WhatsApp outgoing files for Cloud API send', () => {
  assert.deepEqual(whatsAppOutgoingMediaKind({ type: 'image/jpeg', name: 'photo.jpg' }), {
    mediaType: 'image',
    voiceNote: false,
  });
  assert.deepEqual(whatsAppOutgoingMediaKind({ type: 'video/mp4', name: 'clip.mp4' }), {
    mediaType: 'video',
    voiceNote: false,
  });
  assert.deepEqual(whatsAppOutgoingMediaKind({ type: 'audio/ogg;codecs=opus', name: 'voice_1.ogg' }), {
    mediaType: 'audio',
    voiceNote: true,
  });
  assert.deepEqual(whatsAppOutgoingMediaKind({ type: 'application/pdf', name: 'file.pdf' }), {
    mediaType: 'document',
    voiceNote: false,
  });
});
