import React from 'react';
import {
  caseFactsBodyIsList,
  caseFactsHasHebrew,
  caseFactsListItems,
  caseFactsTextDirection,
  parseCaseFactsSections,
  type CaseFactsSection,
} from '../lib/caseFactsDisplay';

type Props = {
  text: string;
  className?: string;
};

function CaseFactsSectionView({
  section,
  hebrewDocument,
}: {
  section: CaseFactsSection;
  hebrewDocument: boolean;
}) {
  const hebrew = hebrewDocument || caseFactsHasHebrew(section.body);
  const dir = hebrew ? 'rtl' : 'ltr';
  const list = caseFactsBodyIsList(section.label, section.body);

  return (
    <div className="min-w-0" dir={dir}>
      {section.label && (
        <p
          className={`m-0 text-sm font-bold text-gray-900 dark:text-base-content ${
            hebrew ? 'text-right' : 'text-start'
          }`}
        >
          {section.label}
        </p>
      )}
      {list ? (
        <ul
          dir={dir}
          className={`mt-1 list-disc space-y-1 text-sm leading-relaxed text-gray-700 dark:text-base-content/80 ${
            hebrew ? 'pr-4 text-right' : 'pl-4 text-start'
          }`}
        >
          {caseFactsListItems(section.body).map((item, itemIndex) => (
            <li key={itemIndex} className="break-words">
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p
          dir={dir}
          className={`m-0 mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-700 dark:text-base-content/80 ${
            hebrew ? 'text-right' : 'text-start'
          }`}
        >
          {section.body}
        </p>
      )}
    </div>
  );
}

const CaseFactsDisplay: React.FC<Props> = ({ text, className }) => {
  const sections = parseCaseFactsSections(text);
  if (sections.length === 0) return null;

  const structured = sections.some((section) => section.label);
  if (!structured) {
    const dir = caseFactsTextDirection(text);
    return (
      <p
        dir={dir}
        className={`m-0 whitespace-pre-wrap break-words text-sm leading-snug text-gray-700 dark:text-base-content/80 ${
          dir === 'rtl' ? 'text-right' : 'text-start'
        } ${className || ''}`}
      >
        {text}
      </p>
    );
  }

  const hebrewDocument = caseFactsHasHebrew(text);

  return (
    <div className={`space-y-4 ${className || ''}`} dir={hebrewDocument ? 'rtl' : 'ltr'}>
      {sections.map((section, index) => (
        <CaseFactsSectionView
          key={`${section.label || 'facts'}-${index}`}
          section={section}
          hebrewDocument={hebrewDocument}
        />
      ))}
    </div>
  );
};

export default CaseFactsDisplay;
