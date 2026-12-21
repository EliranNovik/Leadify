import React, { useMemo, useState } from 'react';
import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import {
  filterWhatsAppIntakeCategories,
  formatWhatsAppIntakeCategoryLabel,
  type WhatsAppIntakeCategory,
} from '../../lib/whatsappIntakeApi';

type Props = {
  loading: boolean;
  converting: boolean;
  categories: WhatsAppIntakeCategory[];
  proposedCategoryId: number | null;
  onCancel: () => void;
  onSaveCategory: (categoryId: number) => void;
  onSkip: () => void;
};

const WhatsAppConvertLeadCategoryModal: React.FC<Props> = ({
  loading,
  converting,
  categories,
  proposedCategoryId,
  onCancel,
  onSaveCategory,
  onSkip,
}) => {
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const proposedCategory = categories.find((category) => Number(category.id) === Number(proposedCategoryId)) || null;
  const proposedLabel = formatWhatsAppIntakeCategoryLabel(proposedCategory);
  const filteredCategories = useMemo(
    () => filterWhatsAppIntakeCategories(categories, query),
    [categories, query],
  );
  const busy = loading || converting;

  return (
    <div className="fixed inset-0 z-[10050] bg-black bg-opacity-50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[86vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h3 className="text-lg font-semibold text-gray-900">Convert to Lead</h3>
          <button
            type="button"
            onClick={onCancel}
            disabled={converting}
            className="btn btn-ghost btn-sm btn-circle"
            aria-label="Close"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <div className="loading loading-spinner loading-lg text-green-600"></div>
            </div>
          ) : (
            <>
              <p className="text-sm text-gray-600">
                Save the category proposed by AI on this new lead, choose a different category, or skip this step.
              </p>

              {proposedLabel ? (
                <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-green-700">AI proposed category</p>
                  <p className="mt-1 text-sm font-semibold text-gray-900">{proposedLabel}</p>
                  <button
                    type="button"
                    disabled={busy || !proposedCategoryId}
                    className="btn btn-sm mt-3 rounded-full bg-green-600 hover:bg-green-700 text-white border-0"
                    onClick={() => proposedCategoryId && onSaveCategory(proposedCategoryId)}
                  >
                    Save proposed category
                  </button>
                </div>
              ) : (
                <p className="text-sm text-gray-500">
                  Choose a category for this lead, or skip and create the lead without one.
                </p>
              )}

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-800" htmlFor="convert-lead-category-search">
                  Choose a different category
                </label>
                <div className="relative">
                  <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                  <input
                    id="convert-lead-category-search"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search category"
                    className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    disabled={busy}
                  />
                </div>
                <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200">
                  {filteredCategories.length === 0 ? (
                    <p className="px-3 py-4 text-sm text-gray-500">No matching categories</p>
                  ) : (
                    filteredCategories.map((category) => {
                      const selected = Number(selectedCategoryId) === Number(category.id);
                      return (
                        <button
                          key={category.id}
                          type="button"
                          disabled={busy}
                          onClick={() => setSelectedCategoryId(Number(category.id))}
                          className={`w-full text-left px-3 py-2 text-sm border-b border-gray-100 last:border-b-0 ${
                            selected ? 'bg-green-50 text-green-900 font-medium' : 'hover:bg-gray-50 text-gray-800'
                          }`}
                        >
                          {formatWhatsAppIntakeCategoryLabel(category)}
                        </button>
                      );
                    })
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy || !selectedCategoryId}
                  className="btn btn-sm rounded-full"
                  onClick={() => selectedCategoryId && onSaveCategory(selectedCategoryId)}
                >
                  Save selected category
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 p-4 border-t border-gray-200">
          <button
            type="button"
            disabled={busy}
            className="btn btn-ghost btn-sm rounded-full"
            onClick={onSkip}
          >
            Skip
          </button>
          <button
            type="button"
            disabled={converting}
            className="btn btn-sm rounded-full"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default WhatsAppConvertLeadCategoryModal;
