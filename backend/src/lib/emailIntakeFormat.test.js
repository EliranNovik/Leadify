const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  formatIntakeEmailReply,
  appendWhatsAppContinue,
  combineEmailIntakeAndMeeting,
  tidyEmailIntakeReply,
  polishEmailIntakeReply,
  applyEmailKeywordBold,
  replyLanguage,
  EMAIL_REPLY_FORMAT_RULES,
  OFFICE_WHATSAPP_LINK,
  OFFICE_WHATSAPP_GREEN,
  ensureEmailMeetingLocationOffer,
  resolveEmailClientName,
  ensureEmailClientGreeting,
  OFFICE_WHATSAPP_ICON,
  emailLooksClearEnough,
  ensureEmailFollowUpQuestions,
  ensureEmailMeetingInterestAsk,
  shapeClearEmailIntakeReply,
} = require('./emailIntakeFormat');

describe('email intake format', () => {
  it('renders several questions as a numbered list', () => {
    const html = formatIntakeEmailReply(
      'Thank you for writing.\n\nPlease confirm the following:\n1. What is your citizenship?\n2. Where were you born?\n3. Do you have supporting documents?',
    );
    assert.match(html, /<ol/);
    assert.match(html, /What is your citizenship/);
    assert.match(html, /Where were you born/);
    assert.match(html, /supporting documents/);
  });

  it('always appends a WhatsApp continue button without showing the office number', () => {
    const html = appendWhatsAppContinue(formatIntakeEmailReply('Thank you for your inquiry.'), 'en');
    assert.match(html, /data-email-whatsapp-continue/);
    assert.doesNotMatch(html, /\+972 55-278-0162/);
    assert.match(html, new RegExp(OFFICE_WHATSAPP_LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const tracked = appendWhatsAppContinue(formatIntakeEmailReply('Thank you for your inquiry.'), 'en', {
      href: 'https://leadify-crm-backend.onrender.com/api/email-intake/continue-whatsapp/abc123',
      code: 'K7M2QP',
    });
    assert.match(tracked, /continue-whatsapp\/abc123/);
    assert.match(tracked, /send code K7M2QP/);
    assert.match(html, /Continue on WhatsApp/);
    assert.match(html, new RegExp(OFFICE_WHATSAPP_GREEN));
    assert.match(html, new RegExp(OFFICE_WHATSAPP_ICON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  it('uses Hebrew WhatsApp wording for Hebrew replies', () => {
    assert.equal(replyLanguage({ language: 'he' }, 'שלום'), 'he');
    const html = appendWhatsAppContinue('<p>שלום</p>', 'he');
    assert.match(html, /המשך בוואטסאפ/);
    assert.match(html, /dir="rtl"/);
  });

  it('keeps remaining intake questions with the meeting step', () => {
    const combined = combineEmailIntakeAndMeeting(
      'Thank you.\n\n1. Did your grandfather hold German citizenship?\n2. When did he leave Germany?',
      'Which city are you currently in, so we can book the meeting at the correct local time?',
    );
    assert.match(combined, /Which city are you currently in/);
    assert.match(combined, /Did your grandfather hold German citizenship/);
    assert.match(combined, /When did he leave Germany/);
  });

  it('keeps city and date questions together and puts availability last', () => {
    const tidy = tidyEmailIntakeReply([
      'Thank you for clarifying. I will forward your inquiry to our legal team.',
      'For the meeting you requested, what city are you currently in?',
      'I remain available if you have any questions in the meantime.',
      'What date and time would work best for the meeting?',
    ].join('\n\n'));
    const cityAt = tidy.indexOf('what city are you currently in');
    const dateAt = tidy.indexOf('What date and time would work best');
    const availableAt = tidy.indexOf('I remain available');
    assert.match(tidy, /Thank you for clarifying/);
    assert.doesNotMatch(tidy, /legal team/);
    assert.ok(cityAt >= 0 && dateAt > cityAt);
    assert.ok(availableAt > dateAt);
    assert.equal(tidy.trim().endsWith('I remain available if you have any questions in the meantime.'), true);
  });

  it('renders important email words in bold', () => {
    const html = formatIntakeEmailReply('We can arrange a *meeting* about *German citizenship*.');
    assert.match(html, /<strong>meeting<\/strong>/);
    assert.match(html, /<strong>German citizenship<\/strong>/);
  });

  it('tells email intake to batch questions and allow a meeting early', () => {
    assert.match(EMAIL_REPLY_FORMAT_RULES, /ask the useful remaining intake questions together/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /If the client asks to book a meeting, asks for availability, or asks for a consultation/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /start the meeting in this email/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /Never tell the client that their email was cut off/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /never say a meeting is booked unless the system created it/i);
  });

  it('removes cutoff excuses from client-facing email replies', () => {
    const cleaned = tidyEmailIntakeReply([
      'נראה שסוף ההודעה נקטע. כדי שנוכל להבין את מלוא הבקשה:',
      '1. באילו מדינות אתם שוקלים להקים פעילות עסקית, מלבד ישראל?',
      '2. מה מסרת הפנייה בנושא ההגירה לארה"ב?',
    ].join('\n\n'));
    assert.doesNotMatch(cleaned, /נקטע/);
    assert.doesNotMatch(cleaned, /מלוא הבקשה/);
    assert.match(cleaned, /מדינות/);
    const english = tidyEmailIntakeReply(
      'It looks like the end of your email was cut off.\n\nWhich country is this about?',
    );
    assert.doesNotMatch(english, /cut off/i);
    assert.match(english, /Which country is this about/);
  });

  it('does not treat translation emails as meeting cases', () => {
    const output = {
      classification: { status: 'matched', categoryId: 105, confidence: 0.92 },
      eligibilityPlausible: true,
      enoughInformation: true,
      intake: { summary: 'Client requests a notarized translation of their birth certificate and asks how to proceed.' },
    };
    assert.equal(emailLooksClearEnough({
      output,
      categoryName: 'Notarized translat',
      inboundText: 'Hello, I need a notarized translation of my birth certificate from Hebrew to English.',
      categoryConfig: [],
      categories: [{ id: 105, name: 'Notarized translat', misc_maincategory: { name: 'Small without meetin' } }],
      messages: [],
    }), false);
    assert.equal(emailLooksClearEnough({
      output,
      categoryName: 'Notarized translat',
      inboundText: 'I need a translation.',
      categoryConfig: [],
      messages: [],
    }), false);
  });

  it('does not treat the client name as the requested service', () => {
    const reply = shapeClearEmailIntakeReply({
      output: {
        classification: { status: 'matched', categoryId: 121, confidence: 0.92 },
        eligibilityPlausible: true,
        enoughInformation: true,
        intake: {
          clientName: 'Bernhard',
          summary: 'Bernhard seeks an initial consultation, a pre-submission review of your conversion-based Aliyah paperwork, and information on fees for further assistance.',
        },
      },
      language: 'en',
      alreadyIntroduced: false,
      categoryName: 'Aliyah',
      clientName: 'Bernhard',
    });
    assert.match(reply, /^Dear Bernhard,/);
    assert.match(reply, /I understand that you need an initial consultation/i);
    assert.doesNotMatch(reply, /need a bernhard/i);
    assert.doesNotMatch(reply, /bernhard seeks/i);
  });

  it('does not reshape a later meeting-time reply as a new clear intake', () => {
    assert.equal(emailLooksClearEnough({
      output: {
        classification: { status: 'matched', categoryId: 105, confidence: 0.92 },
        eligibilityPlausible: true,
        enoughInformation: true,
      },
      categoryName: 'Notarized translat',
      inboundText: '16:30',
      categoryConfig: [],
      messages: [{ direction: 'out', message: 'Would you like to book a meeting with the office?' }],
    }), false);
  });

  it('asks follow-up questions when the email only names the service', () => {
    const requestOnly = {
      classification: { status: 'matched', categoryId: 121, confidence: 0.9 },
      eligibilityPlausible: true,
      enoughInformation: false,
      intake: { summary: 'Wants a German passport' },
    };
    assert.equal(emailLooksClearEnough({
      output: requestOnly,
      categoryName: 'Lived bef 1933,le af',
      inboundText: 'Hi, I am interested in a German passport.',
      categoryConfig: [],
      messages: [],
    }), false);
    assert.equal(emailLooksClearEnough({
      output: {
        ...requestOnly,
        classification: { status: 'matched', categoryId: 129, confidence: 0.99 },
      },
      categoryName: 'Feasibility',
      inboundText: 'Hi there. my name is Frank and i want to get the german citizenship by heritage. Thanks.',
      categoryConfig: [],
      messages: [],
    }), false);
    const questions = ensureEmailFollowUpQuestions(
      'Thank you for writing, Frank. I understand you are interested in German citizenship through ancestry.',
      {
        inboundText: 'Hi there. my name is Frank and i want to get the german citizenship by heritage. Thanks.',
        categoryName: 'Feasibility',
        missingInformation: ['Details of the family connection to Germany and availability of supporting records.'],
        language: 'en',
        clearEnough: false,
        phase: 'collecting',
      },
    );
    const reply = ensureEmailMeetingInterestAsk(questions, 'en');
    assert.match(reply, /Which family member was a German citizen/);
    assert.match(reply, /Would you like to book a meeting/);
  });

  it('skips follow-up questions when the request already includes case details', () => {
    assert.equal(emailLooksClearEnough({
      output: {
        classification: { status: 'matched', categoryId: 129, confidence: 0.95 },
        eligibilityPlausible: true,
        enoughInformation: true,
      },
      categoryName: 'Feasibility',
      inboundText: 'I want German citizenship. My grandmother was born in Berlin and we have her birth certificate.',
      categoryConfig: [],
      messages: [],
    }), true);
    const reply = shapeClearEmailIntakeReply({
      output: {
        intake: { summary: 'German citizenship through a grandmother born in Berlin' },
      },
      language: 'en',
      alreadyIntroduced: false,
      categoryName: 'Feasibility',
      clientName: 'Frank',
    });
    assert.match(reply, /Ramat Gan/);
    assert.match(reply, /date and time/i);
    assert.doesNotMatch(reply, /Which family member was a German citizen/);
  });

  it('asks follow-up questions and a meeting interest when the category is not matched', () => {
    assert.equal(emailLooksClearEnough({
      output: {
        classification: { status: 'identifying', categoryId: null, confidence: 0.4 },
        eligibilityPlausible: false,
        enoughInformation: false,
      },
      inboundText: 'Hello, I need some legal help.',
      categoryConfig: [],
      messages: [],
    }), false);
    const questions = ensureEmailFollowUpQuestions(
      'Thank you for writing. I would like to understand how we can help.',
      {
        inboundText: 'Hello, I need some legal help.',
        categoryName: '',
        language: 'en',
        clearEnough: false,
        phase: 'collecting',
      },
    );
    const reply = ensureEmailMeetingInterestAsk(questions, 'en');
    assert.match(reply, /What exactly would you like the office to review/);
    assert.match(reply, /Would you like to book a meeting/);
  });

  it('does not treat partner-referral or declined categories as clear meeting cases', () => {
    const partnerConfig = [{
      category_id: 50,
      partner_referral: true,
      partner_referral_email_template_id: 12,
    }];
    assert.equal(emailLooksClearEnough({
      output: {
        classification: { status: 'matched', categoryId: 50, confidence: 0.95 },
        eligibilityPlausible: true,
      },
      inboundText: 'I need help with a US visa.',
      categoryConfig: partnerConfig,
      messages: [],
    }), false);
    const declinedConfig = [{
      category_id: 51,
      partner_referral: true,
    }];
    assert.equal(emailLooksClearEnough({
      output: {
        classification: { status: 'matched', categoryId: 51, confidence: 0.95 },
        eligibilityPlausible: true,
      },
      inboundText: 'Can you handle this type of case?',
      categoryConfig: declinedConfig,
      messages: [],
    }), false);
  });

  it('greets the client by a name taken from the email', () => {
    assert.equal(resolveEmailClientName({
      senderName: 'Jane Cohen',
      senderEmail: 'jane.cohen@example.com',
      inboundText: 'Hello, I need a notarized translation.',
    }), 'Jane Cohen');
    assert.equal(resolveEmailClientName({
      senderName: 'jane.cohen@example.com',
      senderEmail: 'jane.cohen@example.com',
      inboundText: 'My name is David Levi.\nI need a translation.',
    }), 'David Levi');
    assert.equal(resolveEmailClientName({
      senderName: 'jane.cohen@example.com',
      senderEmail: 'jane.cohen@example.com',
      inboundText: 'I am interested in a German passport.',
    }), '');
    assert.equal(resolveEmailClientName({
      senderName: 'Account Display Name',
      senderEmail: 'client@example.com',
      inboundText: 'Hello, I need help.',
    }), 'Account Display Name');
    const reply = ensureEmailClientGreeting('Thank you for your email.\n\nI understand that you need a translation.', {
      language: 'en',
      senderName: 'Jane Cohen',
      inboundText: 'Hello, I need a translation.',
    });
    assert.match(reply, /^Dear Jane Cohen,/);
    assert.doesNotMatch(reply, /Thank you for your email/);
  });

  it('does not greet a Hebrew client twice when the reply already starts with שלום', () => {
    const reply = ensureEmailClientGreeting(
      'שלום Jane Cohen,\nאני העוזר הווירטואלי של המשרד.\n\nאני מבין שאתם זקוקים לסיוע.',
      {
        language: 'he',
        senderName: 'Jane Cohen',
        inboundText: 'שלום, אני צריך עזרה.',
      },
    );
    assert.equal((reply.match(/שלום Jane Cohen,/g) || []).length, 1);
    assert.match(reply, /^שלום Jane Cohen,/);
    assert.match(reply, /העוזר הווירטואלי של המשרד/);
    const shaped = ensureEmailClientGreeting(
      'שלום Jane Cohen,\n\nאני העוזר הווירטואלי של המשרד.\n\nאני מבין שאתם זקוקים לסיוע.',
      {
        language: 'he',
        senderName: 'Jane Cohen',
      },
    );
    assert.equal((shaped.match(/שלום Jane Cohen,/g) || []).length, 1);
  });

  it('asks Ramat Gan or online when offering an email meeting', () => {
    const reply = ensureEmailMeetingLocationOffer(
      'I understand that you need a notarized translation.\n\nIn the meantime, would you like to book a meeting with the office to discuss the case?',
      'en',
    );
    assert.match(reply, /Ramat Gan/);
    assert.match(reply, /or online/i);
    assert.doesNotMatch(reply, /would you like to book a meeting/i);
    const bookedAsk = ensureEmailMeetingLocationOffer(
      'I understand that you need An initial consultation.\n\nYou may send the documents to this email. We will review them with your inquiry.\n\nThe meeting is mostly free. The office will contact you before the meeting and let you know.',
      'en',
      { askDateTime: true },
    );
    const polished = applyEmailKeywordBold(polishEmailIntakeReply(bookedAsk));
    assert.match(polished, /you need an initial consultation/i);
    assert.match(polished, /To arrange the meeting/);
    assert.match(polished, /\*Ramat Gan\*/);
    assert.match(polished, /or online/i);
    assert.match(polished, /\*date and time\*/i);
    assert.doesNotMatch(polished, /\*meeting\*/i);
    assert.doesNotMatch(polished, /you need An/);
    const withSlots = ensureEmailMeetingLocationOffer(
      'I understand that you need an initial consultation.',
      'en',
      {
        askDateTime: true,
        slotOffers: [
          { date: '2027-01-03', times: ['10:00', '14:00'] },
          { date: '2027-01-04', times: ['11:00', '15:00'] },
        ],
      },
    );
    assert.match(withSlots, /Ramat Gan/);
    assert.match(withSlots, /Open times on the next working days/);
    assert.match(withSlots, /10:00/);
    assert.doesNotMatch(withSlots, /What \*date and time\*/);
    const polishedSlots = polishEmailIntakeReply(withSlots);
    assert.match(polishedSlots, /Open times on the next working days/);
    assert.match(polishedSlots, /10:00/);
    assert.doesNotMatch(polishedSlots, /What date and time would work best/);
    const combinedSlots = combineEmailIntakeAndMeeting(
      'Thank you.\n\n1. Did your grandfather hold German citizenship?\n2. When did he leave Germany?\n3. Do you have documents?',
      withSlots,
    );
    assert.match(combinedSlots, /Open times on the next working days/);
    assert.doesNotMatch(combinedSlots, /Did your grandfather hold German citizenship/);
  });

  it('tells email intake to skip questions when the first email is already clear', () => {
    assert.match(EMAIL_REPLY_FORMAT_RULES, /enoughInformation true/);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /do not start with intake questions/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /german citizenship by heritage/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /Naming the citizenship or passport service alone is not enough/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /already gives some case information/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /I need a translation/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /forwards that email to the colleague/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /partner-referral category/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /office does not work this category/i);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /Small without meeting/);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /do not offer or book a meeting/);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /creates the lead immediately/);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /asks for an update/);
    assert.match(EMAIL_REPLY_FORMAT_RULES, /not a new inquiry/);
  });
});
