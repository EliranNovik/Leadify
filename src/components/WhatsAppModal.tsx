import React from 'react';
import WhatsAppPage, { type WhatsAppPageSelectedContact } from '../pages/WhatsAppPage';

export type WhatsAppModalSelectedContact = WhatsAppPageSelectedContact;

interface WhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedContact?: WhatsAppPageSelectedContact | null;
}

const WhatsAppModal: React.FC<WhatsAppModalProps> = ({ isOpen, onClose, selectedContact }) => {
  if (!isOpen) return null;

  return (
    <div className="wa-screen fixed inset-0 z-[9999] bg-gray-100">
      <WhatsAppPage selectedContact={selectedContact} onClose={onClose} />
    </div>
  );
};

export default WhatsAppModal;
