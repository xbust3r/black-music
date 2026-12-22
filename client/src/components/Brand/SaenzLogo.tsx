import React from 'react';

interface SaenzLogoProps {
  className?: string;
  'aria-hidden'?: boolean;
}

export const SaenzLogo: React.FC<SaenzLogoProps> = ({
  className = 'h-6 w-6',
  'aria-hidden': ariaHidden = true,
}) => {
  return (
    <svg
      viewBox="0 0 496 539"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden={ariaHidden}
    >
      <path
        d="M434 123L353 200.5L315 164.5L368.047 115H187.5L117 181.695V182.821L290.454 342.44L253.157 380.096L62 204V161L167 62H434V123Z"
        fill="#2A78B6"
      />
      <path
        d="M62 416.096L143 338.596L181 374.596L127.953 424.096L308.5 424.096L379 357.4L379 356.274L205.546 196.655L242.843 159L434 335.096L434 378.096L329 477.096L62 477.096L62 416.096Z"
        fill="#40AE71"
      />
    </svg>
  );
};
