const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  isSystemLoggedEmployee,
  manualInteractionIsEmployeeSaved,
  jsonManualInteractionsHaveEmployee,
  outboundWhatsAppIsEmployee,
  outboundEmailIsEmployee,
} = require('./whatsappIntakeEmployeeInteraction');

describe('employee interaction intake guard', () => {
  it('treats Interactions tab manual rows as employee-saved', () => {
    assert.equal(manualInteractionIsEmployeeSaved({
      id: 'manual_1',
      employee: 'Maya Cohen',
      kind: 'call',
    }), true);
    assert.equal(manualInteractionIsEmployeeSaved({
      id: 'manual_2',
      employee: 'You',
      kind: 'email',
      employee_id: 44,
    }), true);
    assert.equal(jsonManualInteractionsHaveEmployee([
      { id: 'manual_3', employee: 'Advisor', kind: 'office' },
    ]), true);
  });

  it('ignores intake-assistant and system rows', () => {
    assert.equal(isSystemLoggedEmployee('Intake Assistant'), true);
    assert.equal(manualInteractionIsEmployeeSaved({
      employee: 'Intake Assistant',
      kind: 'whatsapp',
    }), false);
    assert.equal(outboundWhatsAppIsEmployee({
      direction: 'out',
      sender_name: 'Intake Assistant',
    }), false);
    assert.equal(outboundEmailIsEmployee({
      direction: 'outgoing',
      sender_name: 'email-intake@system',
    }), false);
  });

  it('treats staff WhatsApp and email sends as auto employee interactions', () => {
    assert.equal(outboundWhatsAppIsEmployee({
      direction: 'out',
      sender_name: 'You',
    }), true);
    assert.equal(outboundWhatsAppIsEmployee({
      direction: 'in',
      sender_name: 'Dana',
    }), false);
    assert.equal(outboundEmailIsEmployee({
      direction: 'outgoing',
      sender_name: 'Maya Cohen',
    }), true);
    assert.equal(outboundEmailIsEmployee({
      sender_name: 'Maya Cohen',
    }), false);
    assert.equal(outboundEmailIsEmployee({
      direction: 'in',
      sender_name: 'Dana',
    }), false);
  });
});
