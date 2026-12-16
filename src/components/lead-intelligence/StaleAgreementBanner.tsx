export default function StaleAgreementBanner({ days }: { days: number }) {
  return (
    <div className="rounded-2xl bg-red-600 px-3.5 py-3 text-white shadow-sm">
      <p className="text-sm font-bold leading-5">A long time has passed</p>
      <p className="mt-1 text-sm font-medium leading-5 text-red-50">
        The offer and agreement link were sent {days} days ago. The agreement is still unsigned.
      </p>
    </div>
  );
}
