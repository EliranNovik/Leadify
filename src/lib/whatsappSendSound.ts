const SEND_SOUND_URL = '/sounds/new-request.wav';

let sendSound: HTMLAudioElement | null = null;

/** Short chime after a WhatsApp message is accepted for send. */
export function playWhatsAppMessageSentSound(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!sendSound) {
      sendSound = new Audio(SEND_SOUND_URL);
      sendSound.preload = 'auto';
    }
    sendSound.currentTime = 0;
    sendSound.volume = 0.85;
    void sendSound.play().catch(() => {});
  } catch {
    // A blocked or missing sound must not affect sending.
  }
}
