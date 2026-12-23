const { intakeMessageText } = require('./whatsappIntakeMedia');
const { clientAskedForMeeting, clientAskedMeetingCost, clientAskedToBookMeeting } = require('./whatsappIntakeActions');

const TEST_NEW_INQUIRY_SOURCE = 'test_new_inquiry';

const NEW_INQUIRY_RE = /\b(new inquiry|another inquiry|new case|another case|new matter|another matter|different (case|matter|inquiry)|start (a )?new|new question)\b|פנייה חדשה|פניה חדשה|תיק חדש|עניין חדש|שאלה חדשה|נושא חדש/i;

const OPENING_RE = /^(hi|hello|good (morning|afternoon|evening)|shalom|שלום|היי|הי)\b|\b(i want|i need|can you help|could you help|i am interested|i'm interested|looking for)\b|אני רוצה|אני צריך|אני צריכה|אפשר עזרה|מעוניין|מעוניינת|אשמח לעזרה/i;

const SHORT_CONTINUATION_RE = /^(yes|yes please|sure|ok|okay|please|no|thanks|thank you|כן|לא|תודה|בסדר)[\s!.]*$/i;

function inboundText(rowOrText) {
  if (rowOrText && typeof rowOrText === 'object') {
    return String(intakeMessageText(rowOrText) || rowOrText.message || rowOrText.text || rowOrText.caption || '').trim();
  }
  return String(rowOrText || '').trim();
}

function clientAsksForNewInquiry(text) {
  return NEW_INQUIRY_RE.test(inboundText(text));
}

function looksLikeNewInquiryOpening(text) {
  const value = inboundText(text);
  if (!value) return false;
  if (clientAsksForNewInquiry(value)) return true;
  return OPENING_RE.test(value);
}

function isInquiryContinuation(text, session) {
  const value = inboundText(text);
  if (!value) return true;
  if (clientAsksForNewInquiry(value)) return false;
  if (SHORT_CONTINUATION_RE.test(value)) return true;
  if (clientAskedMeetingCost(value, session) || clientAskedToBookMeeting(value) || clientAskedForMeeting(value)) return true;
  if (/\b(\d{1,2}:\d{2}|tomorrow|today|tonight|teams|ramat gan)\b|מחר|היום|פגישה|תאריך|שעה/i.test(value)) return true;
  if (session?.meeting_offer_asked_at && value.split(/\s+/).length <= 6 && !looksLikeNewInquiryOpening(value)) return true;
  return false;
}

function sessionAlreadyFinished(session) {
  if (!session) return false;
  if (String(session.lifecycle || '') === 'ready_for_review') return true;
  return Boolean(session.intake_created_lead_id || session.intake_meeting_id);
}

function shouldRestartTestInquiry({ testPhone, session, inboundText: text }) {
  if (!testPhone || !session) return false;
  const value = inboundText(text);
  if (!value) return false;
  if (clientAsksForNewInquiry(value)) return true;
  if (!sessionAlreadyFinished(session)) return false;
  if (isInquiryContinuation(value, session)) return false;
  return looksLikeNewInquiryOpening(value);
}

function isRestartedTestInquiry(session) {
  return String(session?.landing_source || '') === TEST_NEW_INQUIRY_SOURCE;
}

module.exports = {
  TEST_NEW_INQUIRY_SOURCE,
  clientAsksForNewInquiry,
  looksLikeNewInquiryOpening,
  isInquiryContinuation,
  sessionAlreadyFinished,
  shouldRestartTestInquiry,
  isRestartedTestInquiry,
};
