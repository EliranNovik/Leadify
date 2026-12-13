import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import ExternalUserLeadDetailsModal from '../components/ExternalUserLeadDetailsModal';
import { useExternalUser } from '../hooks/useExternalUser';

/** Full-page lead view opened from the external header search. */
export default function ExternalUserLeadPage() {
  const { leadId = '' } = useParams();
  const { isExternalUser, isLoading, isResolved } = useExternalUser();
  const decoded = decodeURIComponent(leadId);

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center bg-gray-100 dark:bg-base-300">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (isResolved && !isExternalUser) {
    return <Navigate to="/" replace />;
  }

  return (
    <ExternalUserLeadDetailsModal
      isOpen
      variant="page"
      leadId={decoded}
      onClose={() => {}}
    />
  );
}
