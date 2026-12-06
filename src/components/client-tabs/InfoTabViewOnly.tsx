import React, { useState, useEffect } from 'react';
import { ClientTabProps } from '../../types/client';
import { InformationCircleIcon } from '@heroicons/react/24/outline';
import { ClientTabPageHeader } from './ClientTabPageHeader';
import { supabase } from '../../lib/supabase';

// Helper function to decode HTML entities
const decodeHtmlEntities = (text: string): string => {
  if (!text) return '';
  const textarea = document.createElement('textarea');
  textarea.innerHTML = text;
  return textarea.value;
};

// Helper function to strip HTML tags from text
const stripHtmlTags = (text: string): string => {
  if (!text) return '';
  let decoded = decodeHtmlEntities(text);
  decoded = decodeHtmlEntities(decoded);
  decoded = decoded.replace(/<\/p>/gi, '\n\n');
  decoded = decoded.replace(/<\/div>/gi, '\n');
  decoded = decoded.replace(/<\/tr>/gi, '\n');
  decoded = decoded.replace(/<\/td>/gi, ' ');
  decoded = decoded.replace(/<\/th>/gi, ' ');
  decoded = decoded.replace(/<\/li>/gi, '\n');
  decoded = decoded.replace(/<\/h[1-6]>/gi, '\n\n');
  decoded = decoded.replace(/<br\s*\/?>/gi, '\n');
  decoded = decoded.replace(/<\/blockquote>/gi, '\n\n');
  const withoutTags = decoded.replace(/<[^>]*>/g, '');
  let finalDecoded = decodeHtmlEntities(withoutTags);
  finalDecoded = finalDecoded.replace(/_/g, ' ');
  finalDecoded = finalDecoded.replace(/[ \t]+/g, ' ');
  finalDecoded = finalDecoded.replace(/^[ \t]+/gm, '');
  finalDecoded = finalDecoded.replace(/[ \t]+$/gm, '');
  finalDecoded = finalDecoded.replace(/\n{3,}/g, '\n\n');
  return finalDecoded.trim();
};

// Helper function to clean up text formatting
const formatNoteText = (text: string): string => {
  if (!text) return '';
  return text
    .replace(/\\r\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
};

// Helper function to detect Hebrew text and apply RTL alignment
const getTextAlignment = (text: string): string => {
  if (!text) return 'text-left';
  const hebrewRegex = /[\u0590-\u05FF]/;
  return hebrewRegex.test(text) ? 'text-right' : 'text-left';
};

// Helper function to get the correct field value based on lead type
const getFieldValue = (client: any, fieldName: string, legacyFieldName?: string) => {
  if (client.lead_type === 'legacy') {
    const fieldToUse = legacyFieldName || fieldName;
    return client[fieldToUse];
  }
  return client[fieldName];
};

const NoteCreatedMeta = ({
  createdBy,
  createdAt,
  editedBy,
  editedAt,
}: {
  createdBy?: unknown;
  createdAt?: unknown;
  editedBy?: unknown;
  editedAt?: unknown;
}) => {
  const by = String(createdBy ?? '').trim() || String(editedBy ?? '').trim();
  if (!by || by.toLowerCase() === 'unknown') return null;
  const at = createdAt || editedAt;
  if (at == null || at === '') return null;
  const date = new Date(String(at));
  if (Number.isNaN(date.getTime())) return null;
  return (
    <div className="text-xs text-gray-400 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1">
      <span>Created by {by}</span>
      <span>{date.toLocaleString()}</span>
    </div>
  );
};

// Helper function to determine if this is a legacy lead
const isLegacyLead = (client: any) => {
  return client.lead_type === 'legacy' || client.id?.toString().startsWith('legacy_');
};

const InfoTabViewOnly: React.FC<ClientTabProps> = ({ client }) => {
  if (!client) {
    return <div className="flex justify-center items-center h-32"><span className="loading loading-spinner loading-md text-primary"></span></div>;
  }

  const isLegacy = isLegacyLead(client);

  // Get field values with proper mapping for legacy leads
  const getProbability = () => {
    const prob = getFieldValue(client, 'probability');
    if (typeof prob === 'string') {
      return prob === '' ? 50 : (parseInt(prob) || 50);
    }
    return prob !== null && prob !== undefined ? Number(prob) : 50;
  };

  const getSpecialNotes = () => {
    const notes = getFieldValue(client, 'special_notes');
    return notes ? [notes] : [];
  };

  const getGeneralNotes = () => {
    const notes = isLegacy ? getFieldValue(client, 'notes') : getFieldValue(client, 'general_notes');
    return notes || '';
  };

  const getTags = () => {
    const tags = isLegacy ? getFieldValue(client, 'category') : getFieldValue(client, 'tags');
    return tags || '';
  };

  const getFacts = () => {
    const facts = isLegacy ? getFieldValue(client, 'description') : getFieldValue(client, 'facts');
    
    if (!facts) {
      return [];
    }
    
    try {
      const parsedFacts = JSON.parse(facts);
      
      if (typeof parsedFacts === 'object' && parsedFacts !== null) {
        const nonNullFacts = Object.entries(parsedFacts)
          .filter(([key, value]) => value !== null && value !== undefined && value !== '')
          .map(([key, value]) => {
            let processedValue = typeof value === 'string' ? value.replace(/n\//g, '\n') : String(value || '');
            processedValue = stripHtmlTags(processedValue);
            return { key, value: processedValue };
          });
        
        return nonNullFacts;
      }
      
      let processedFacts = typeof facts === 'string' ? facts.replace(/n\//g, '\n') : String(facts || '');
      processedFacts = stripHtmlTags(processedFacts);
      const result = [{ key: 'facts', value: processedFacts }];
      return result;
    } catch (error) {
      let processedFacts = typeof facts === 'string' ? facts.replace(/n\//g, '\n') : String(facts || '');
      processedFacts = stripHtmlTags(processedFacts);
      const result = [{ key: 'facts', value: processedFacts }];
      return result;
    }
  };

  // State for eligibility status and section eligibility (for legacy leads)
  const [eligibilityStatus, setEligibilityStatus] = useState<string>('');
  const [sectionEligibility, setSectionEligibility] = useState<string>('');
  const [currentUserFollowup, setCurrentUserFollowup] = useState<string | null>(null);

  // Function to fetch eligibility data for legacy leads
  const fetchLegacyEligibilityData = async () => {
    if (!isLegacy || !client?.id) return;
    
    try {
      const legacyId = client.id.toString().replace('legacy_', '');
      const { data, error } = await supabase
        .from('leads_lead')
        .select('expert_examination, section_eligibility, eligibilty_date, eligibility_status, eligibility_status_timestamp')
        .eq('id', legacyId)
        .single();
      
      if (error) {
        console.error('Error fetching legacy eligibility data:', error);
        return;
      }
      
      if (data) {
        let eligibilityValue = '';
        
        if (data.eligibility_status) {
          eligibilityValue = data.eligibility_status;
        } else {
          const examValue = Number(data.expert_examination);
          if (examValue === 8) {
            eligibilityValue = 'feasible_no_check';
          } else if (examValue === 1) {
            eligibilityValue = 'not_feasible';
          } else if (examValue === 5) {
            eligibilityValue = 'feasible_check';
          }
        }
        
        setEligibilityStatus(eligibilityValue);
        setSectionEligibility(data.section_eligibility || '');
      }
    } catch (error) {
      console.error('Error in fetchLegacyEligibilityData:', error);
    }
  };

  // Fetch eligibility data for legacy leads on mount
  useEffect(() => {
    if (isLegacy) {
      fetchLegacyEligibilityData();
    } else {
      setEligibilityStatus(getFieldValue(client, 'eligibility_status') || '');
      setSectionEligibility(getFieldValue(client, 'section_eligibility') || '');
    }
  }, [client?.id, client?.lead_type]);

  const getEligibilityStatus = () => {
    if (isLegacy) {
      return eligibilityStatus;
    }
    return getFieldValue(client, 'eligibility_status') || '';
  };

  const getEligibleStatus = () => {
    if (isLegacy) {
      const eligibile = getFieldValue(client, 'eligibile');
      return eligibile === 'true' || eligibile === true;
    }
    return getFieldValue(client, 'eligible') === true || getFieldValue(client, 'eligible') === 'true';
  };

  // Fetch current user's follow-up
  useEffect(() => {
    const fetchUserFollowup = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user?.email) return;

        const { data: userData } = await supabase
          .from('users')
          .select('id')
          .eq('email', user.email)
          .single();

        if (!userData?.id) return;

        const clientId = isLegacy ? client.id.toString().replace('legacy_', '') : client.id;
        const { data: followupData } = await supabase
          .from('follow_ups')
          .select('follow_up_date')
          .eq('lead_id', clientId)
          .eq('user_id', userData.id)
          .order('follow_up_date', { ascending: true })
          .limit(1)
          .maybeSingle();

        if (followupData?.follow_up_date) {
          setCurrentUserFollowup(followupData.follow_up_date);
        }
      } catch (error) {
        console.error('Error fetching user follow-up:', error);
      }
    };

    fetchUserFollowup();
  }, [client?.id, isLegacy]);

  const getNextFollowup = () => {
    return currentUserFollowup;
  };

  const probability = getProbability();
  const eligible = getEligibleStatus();
  const specialNotes = getSpecialNotes();
  const generalNotes = getGeneralNotes();
  const factsOfCase = getFacts();

  const getEligibilityDisplay = (status: string | undefined) => {
    switch (status) {
      case 'feasible_no_check':
        return { text: 'Feasible (no check)', className: 'badge-success text-success-content' };
      case 'feasible_check':
        return { text: 'Feasible (further check)', className: 'badge-warning text-warning-content' };
      case 'not_feasible':
        return { text: 'No feasibility', className: 'badge-error text-error-content' };
      default:
        return { text: 'Not checked', className: 'badge-neutral' };
    }
  };

  const eligibilityDisplay = getEligibilityDisplay(getEligibilityStatus());

  // Follow-up status logic
  const today = new Date();
  const nextFollowupValue = getNextFollowup();
  const nextFollowupDate = nextFollowupValue ? new Date(nextFollowupValue) : null;
  let followupStatus = '';
  let followupCountdown = '';
  if (nextFollowupDate) {
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const followupMidnight = new Date(nextFollowupDate.getFullYear(), nextFollowupDate.getMonth(), nextFollowupDate.getDate());
    const diffDays = Math.floor((todayMidnight.getTime() - followupMidnight.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays === -1 || diffDays === 0) {
      followupStatus = 'Close to follow up';
    } else if (diffDays === 1) {
      followupStatus = 'Missed!';
    } else if (diffDays < -1) {
      followupCountdown = `Follow up in ${Math.abs(diffDays)} days`;
    }
  }

  // Get section eligibility for display
  const currentSection = isLegacy ? sectionEligibility : (client.section_eligibility ?? '');
  const fileId = String(getFieldValue(client, 'file_id') || '').trim();
  const referenceNumber = String(getFieldValue(client, 'reference_number') || '').trim();
  const overviewPanelClass =
    'rounded-2xl border border-base-200/80 bg-white dark:bg-base-100 dark:border-base-300 overflow-hidden';
  const overviewKickerClass =
    'text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-base-content/50';
  const overviewRowClass = 'flex items-center justify-between gap-3 py-2 text-sm';

  return (
    <div className="p-1 sm:p-2 md:p-3 space-y-3">
      <ClientTabPageHeader
        className="mb-2"
        icon={InformationCircleIcon}
        title="Client Information"
        subtitle="View client details and case information"
      />

      <div className="space-y-3">
        <section className={overviewPanelClass}>
          <div className="px-5 py-3 border-b border-base-200/70">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-base-content">Case overview</h3>
          </div>
          <div className="grid grid-cols-1 divide-y lg:grid-cols-12 lg:divide-y-0 lg:divide-x divide-base-200/70">
            <div className="lg:col-span-4 p-5">
              <p className={`${overviewKickerClass} mb-3`}>Case probability</p>
              <div className="flex items-end justify-between gap-3 mb-2">
                <span className="text-4xl font-extrabold leading-none text-gray-900">{probability}%</span>
                <div className="h-2 w-24 rounded-full bg-gray-100 overflow-hidden mb-1">
                  <div className="h-full rounded-full bg-success" style={{ width: `${probability}%` }} />
                </div>
              </div>
            </div>
            <div className="lg:col-span-4 p-5">
              <p className={`${overviewKickerClass} mb-3`}>Eligibility</p>
              <div className={overviewRowClass}>
                <span className="text-gray-600">Status</span>
                <span className="font-semibold text-gray-900">
                  {eligibilityDisplay.text}
                  {['feasible_no_check', 'feasible_check'].includes(getEligibilityStatus() ?? '') && currentSection
                    ? ` · ${currentSection}`
                    : ''}
                </span>
              </div>
              <div className={overviewRowClass}>
                <span className="text-gray-600">Eligibility decided</span>
                <span className="font-semibold text-gray-900">{eligible ? 'Yes' : 'No'}</span>
              </div>
            </div>
            <div className="lg:col-span-4 p-5 space-y-4">
              <p className={overviewKickerClass}>Identifiers</p>
              <div>
                <p className="text-sm text-gray-600 mb-1">File ID</p>
                <p className="text-sm font-semibold text-gray-900 break-all">{fileId || 'None'}</p>
              </div>
              <div className="border-t border-base-200/70 pt-4">
                <p className="text-sm text-gray-600 mb-1">Aktenzeichen</p>
                <p className="text-sm font-semibold text-gray-900 break-all">{referenceNumber || 'None'}</p>
              </div>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <section className={`${overviewPanelClass} lg:col-span-4`}>
            <div className="px-5 py-3 border-b border-base-200/70">
              <h3 className="text-lg font-semibold text-gray-900">Follow-up</h3>
            </div>
            <div className="p-5 space-y-2">
              {nextFollowupDate ? (
                <>
                  <p className={overviewKickerClass}>Next follow-up</p>
                  <p className="text-base font-semibold text-gray-900">{nextFollowupDate.toLocaleDateString()}</p>
                  {followupStatus ? <p className="text-xs font-medium text-amber-700">{followupStatus}</p> : null}
                  {followupCountdown ? <p className="text-xs text-gray-500">{followupCountdown}</p> : null}
                </>
              ) : (
                <p className="text-sm text-gray-500">Not scheduled</p>
              )}
            </div>
          </section>

          <section className={`${overviewPanelClass} lg:col-span-8`}>
            <div className="px-5 py-3 border-b border-base-200/70">
              <h3 className="text-lg font-semibold text-gray-900">Case notes</h3>
            </div>
            <div className="divide-y divide-base-200/70">
              <div className="px-5 py-4 space-y-2">
                <p className={overviewKickerClass}>Facts of case</p>
                {factsOfCase.length > 0 ? (
                  <>
                    <p className={`text-sm text-gray-700 whitespace-pre-wrap break-words ${getTextAlignment(factsOfCase.map((fact) => fact.value).join('\n'))}`}>
                      {factsOfCase
                        .map((fact) => {
                          const displayValue =
                            typeof fact.value === 'string' ? fact.value.replace(/n\//g, '\n') : String(fact.value || '');
                          const hasMultipleKeys = factsOfCase.length > 1 && new Set(factsOfCase.map((f) => f.key)).size > 1;
                          if (hasMultipleKeys || (fact.key !== 'facts' && fact.key)) {
                            return `${fact.key}: ${displayValue}`;
                          }
                          return displayValue;
                        })
                        .join('\n')}
                    </p>
                    <NoteCreatedMeta
                      createdBy={getFieldValue(client, isLegacy ? 'description_created_by' : 'facts_created_by')}
                      createdAt={getFieldValue(client, isLegacy ? 'description_created_at' : 'facts_created_at')}
                      editedBy={getFieldValue(client, isLegacy ? 'description_last_edited_by' : 'facts_last_edited_by')}
                      editedAt={getFieldValue(client, isLegacy ? 'description_last_edited_at' : 'facts_last_edited_at')}
                    />
                  </>
                ) : (
                  <div className="flex justify-center py-2">
                    <span className="inline-flex items-center rounded-full border border-dashed border-base-300 bg-base-200/40 px-3 py-1 text-xs font-medium text-gray-400">
                      Empty
                    </span>
                  </div>
                )}
              </div>
              <div className="px-5 py-4 space-y-2">
                <p className={overviewKickerClass}>Special notes</p>
                {specialNotes.length > 0 ? (
                  <>
                    {specialNotes.map((note, index) => (
                      <p
                        key={index}
                        className={`text-sm text-gray-700 whitespace-pre-wrap break-words ${getTextAlignment(formatNoteText(note))}`}
                      >
                        {formatNoteText(note)}
                      </p>
                    ))}
                    <NoteCreatedMeta
                      createdBy={getFieldValue(client, 'special_notes_created_by')}
                      createdAt={getFieldValue(client, 'special_notes_created_at')}
                      editedBy={getFieldValue(client, 'special_notes_last_edited_by')}
                      editedAt={getFieldValue(client, 'special_notes_last_edited_at')}
                    />
                  </>
                ) : (
                  <div className="flex justify-center py-2">
                    <span className="inline-flex items-center rounded-full border border-dashed border-base-300 bg-base-200/40 px-3 py-1 text-xs font-medium text-gray-400">
                      Empty
                    </span>
                  </div>
                )}
              </div>
              <div className="px-5 py-4 space-y-2">
                <p className={overviewKickerClass}>General notes</p>
                {generalNotes ? (
                  <>
                    <p className={`text-sm text-gray-800 whitespace-pre-wrap break-words ${getTextAlignment(formatNoteText(generalNotes))}`}>
                      {formatNoteText(generalNotes)}
                    </p>
                    <NoteCreatedMeta
                      createdBy={getFieldValue(client, isLegacy ? 'notes_created_by' : 'general_notes_created_by')}
                      createdAt={getFieldValue(client, isLegacy ? 'notes_created_at' : 'general_notes_created_at')}
                      editedBy={getFieldValue(client, isLegacy ? 'notes_last_edited_by' : 'general_notes_last_edited_by')}
                      editedAt={getFieldValue(client, isLegacy ? 'notes_last_edited_at' : 'general_notes_last_edited_at')}
                    />
                  </>
                ) : (
                  <div className="flex justify-center py-2">
                    <span className="inline-flex items-center rounded-full border border-dashed border-base-300 bg-base-200/40 px-3 py-1 text-xs font-medium text-gray-400">
                      Empty
                    </span>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default InfoTabViewOnly;
