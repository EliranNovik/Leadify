import React from 'react';
import GenericCRUDManager from './GenericCRUDManager';
import { applyZoomPasscodeToUrl } from '../../lib/meetingLocationUtils';

const stripHtml = (value: unknown): string => {
  if (typeof value !== 'string') return '';

  let sanitized = value
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ');

  // Collapse duplicated escape sequences one more time in case of double-encoded strings
  sanitized = sanitized.replace(/\\+/g, '');

  return sanitized.trim();
};

const buildAddressPreview = (value: unknown): string => {
  const clean = stripHtml(value);
  if (!clean) return '—';

  const sentenceBoundary = clean.indexOf('.');
  const lineBreak = clean.indexOf('\n');
  const cutoffCandidates = [sentenceBoundary, lineBreak].filter((idx) => idx > -1);
  const cutoff = cutoffCandidates.length ? Math.min(...cutoffCandidates) : -1;

  const preview = cutoff > -1 ? clean.slice(0, cutoff + (clean[cutoff] === '.' ? 1 : 0)) : clean.trim();
  const trimmed = preview.trim();
  return trimmed ? `${trimmed} ...` : '—';
};

const MeetingLocationsManager: React.FC = () => {
  const fields = [
    {
      name: 'name',
      label: 'Location Name',
      type: 'text' as const,
      required: true,
      placeholder: 'e.g., Tel Aviv Office'
    },
    {
      name: 'default_link',
      label: 'Default Link',
      type: 'text' as const,
      required: false,
      placeholder: 'https://us06web.zoom.us/j/6157144110',
      prepareValueForSave: (value: any, record?: any) => {
        const link = typeof value === 'string' ? value.trim() : '';
        const passcode =
          record?.zoom_passcode != null ? String(record.zoom_passcode).trim() : '';
        return applyZoomPasscodeToUrl(link, passcode);
      }
    },
    {
      name: 'zoom_passcode',
      label: 'Zoom Passcode',
      type: 'text' as const,
      required: false,
      searchable: false,
      placeholder: 'e.g. FKgn9U',
      prepareValueForSave: (value: unknown) => {
        if (value == null) return null;
        const trimmed = String(value).trim();
        return trimmed || null;
      }
    },
    {
      name: 'address',
      label: 'Address',
      type: 'textarea' as const,
      required: false,
      placeholder: 'Street, City, Notes',
      formatValue: (value: unknown) => (
        <span className="block max-w-xs whitespace-pre-wrap text-sm text-gray-700">
          {buildAddressPreview(value)}
        </span>
      ),
      prepareValueForForm: (value: unknown) => stripHtml(value),
      prepareValueForSave: (value: unknown) =>
        typeof value === 'string' ? stripHtml(value) : ''
    },
    {
      name: 'address_en',
      label: 'Address (English)',
      type: 'textarea' as const,
      required: false,
      placeholder: 'English address for EN email/WhatsApp templates',
      formatValue: (value: unknown) => (
        <span className="block max-w-xs whitespace-pre-wrap text-sm text-gray-700">
          {buildAddressPreview(value)}
        </span>
      ),
      prepareValueForForm: (value: unknown) => stripHtml(value),
      prepareValueForSave: (value: unknown) =>
        typeof value === 'string' ? stripHtml(value) : ''
    },
    {
      name: 'is_physical_location',
      label: 'Physical Location',
      type: 'boolean' as const,
      required: false
    },
    {
      name: 'is_active',
      label: 'Active',
      type: 'boolean' as const,
      required: false,
      defaultValue: true
    }
  ];

  return (
    <GenericCRUDManager
      tableName="tenants_meetinglocation"
      fields={fields}
      title="Meeting Location"
      description="Manage meeting locations. For Zoom rooms, set the passcode so invitation links include it and clients can join without typing the code."
      pageSize={10}
      sortColumn="id"
      booleanStorage="native"
    />
  );
};

export default MeetingLocationsManager;