import React from 'react';

const PortalTitleFlagWatermark: React.FC<{ kind: 'german' | 'austrian' }> = ({ kind }) => {
  const src =
    kind === 'german' ? '/portal-german-state-flag.jpg' : '/portal-austrian-state-flag.jpg';

  return (
    <img
      src={src}
      alt=""
      aria-hidden
      className="portal-title-flag hidden h-12 w-[4.75rem] rounded-md object-cover shadow-[0_8px_18px_rgba(15,23,42,0.12)] ring-1 ring-black/10 md:block"
    />
  );
};

export default PortalTitleFlagWatermark;
