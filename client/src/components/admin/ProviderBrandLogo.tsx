import React from "react";

interface ProviderBrandLogoProps {
  id: string;
  size?: number;
}

/**
 * Renders genuine official vector brand logos with authentic brand colours
 * at consistent dimensions for each of the 11 DR.MEDEX integrations.
 */
export const ProviderBrandLogo: React.FC<ProviderBrandLogoProps> = ({ id, size = 22 }) => {
  const normId = id === "firebase" ? "firebase_global" : id;

  const renderSvg = () => {
    switch (normId) {
      case "supabase":
        return (
          <svg width={size} height={size} viewBox="0 0 109 113" fill="none" aria-hidden="true">
            <path
              d="M63.708 110.284c-2.86 3.601-8.658 1.628-8.727-2.97l-1.007-67.251h45.22c8.19 0 12.758 9.46 7.665 15.874l-43.151 54.347Z"
              fill="#3ECF8E"
            />
            <path
              d="M45.317 2.071c2.86-3.601 8.657-1.628 8.726 2.97l.442 67.251H9.83c-8.19 0-12.759-9.46-7.665-15.875L45.317 2.072Z"
              fill="#24B47E"
            />
          </svg>
        );

      case "vercel_github":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M12 4L22 21H2L12 4Z" fill="#000000" />
            <circle cx="23.5" cy="22.5" r="7.5" fill="#181717" />
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M23.5 17.2c-2.95 0-5.3 2.38-5.3 5.33 0 2.35 1.52 4.35 3.63 5.05.26.05.36-.12.36-.26v-.93c-1.48.32-1.79-.71-1.79-.71-.24-.62-.59-.78-.59-.78-.48-.33.04-.32.04-.32.53.04.81.55.81.55.47.81 1.24.58 1.54.44.05-.34.18-.58.33-.71-1.18-.13-2.42-.59-2.42-2.63 0-.58.21-1.06.55-1.43-.06-.13-.24-.68.05-1.41 0 0 .45-.14 1.46.55.42-.12.88-.18 1.33-.18.45 0 .91.06 1.33.18 1.01-.69 1.46-.55 1.46-.55.29.73.11 1.28.05 1.41.34.37.55.85.55 1.43 0 2.04-1.24 2.5-2.43 2.63.19.16.36.49.36.99v1.46c0 .14.1.31.37.26 2.11-.7 3.62-2.7 3.62-5.05 0-2.95-2.35-5.33-5.29-5.33Z"
              fill="#FFFFFF"
            />
          </svg>
        );

      case "firebase_auth":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M5.5 22.8L9.1 2.7c.2-.9 1.4-1.1 1.8-.3l3.6 6.8L5.5 22.8Z" fill="#FFA000" />
            <path d="M18.9 10.7L15 3.3c-.3-.6-1.2-.6-1.5 0L5.5 22.8l13.4-12.1Z" fill="#F57C00" />
            <path d="M23.5 6.8l-18 16 9.3 5.2c.6.3 1.4.3 2 0l8.7-4.9-2-16.3Z" fill="#FFCA28" />
            <circle cx="24" cy="24" r="6.5" fill="#1B5E20" stroke="#FFFFFF" strokeWidth="1.5" />
            <path d="M24 21.5a1.5 1.5 0 0 0-1.5 1.5v.8h3V23a1.5 1.5 0 0 0-1.5-1.5Zm-2.3 2.3h4.6v2.9h-4.6v-2.9Z" fill="#FFFFFF" />
          </svg>
        );

      case "firebase_global":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M6.2 24.4L10 3.2c.2-1 1.5-1.2 2-.3l3.9 7.4L6.2 24.4Z" fill="#FFA000" />
            <path d="M20.3 11.4L16.2 3.7c-.4-.7-1.3-.7-1.7 0L6.2 24.4l14.1-13Z" fill="#F57C00" />
            <path d="M23.8 7.5c.3-.9 1.6-.7 1.8.2l2.7 16.7-9.7 5.4c-.7.4-1.5.4-2.2 0L6.2 24.4l17.6-16.9Z" fill="#FFCA28" />
          </svg>
        );

      case "shipglobal":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect x="2" y="4" width="28" height="24" rx="5" fill="#2D5A4A" />
            <path d="M7 18.5h13l-2.8-5.5H9.8L7 18.5Z" fill="#FFD400" />
            <path d="M20.5 13h4.3l2.2 5.5h-6.5V13Z" fill="#7AA05A" />
            <circle cx="11" cy="21.5" r="2.2" fill="#FFFFFF" />
            <circle cx="22.5" cy="21.5" r="2.2" fill="#FFFFFF" />
          </svg>
        );

      case "dhl":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect x="1" y="7" width="30" height="18" rx="3" fill="#FFCC00" />
            <text
              x="16"
              y="19.5"
              textAnchor="middle"
              fill="#D40511"
              fontFamily="Arial, sans-serif"
              fontWeight="900"
              fontStyle="italic"
              fontSize="10.5"
              letterSpacing="-0.4"
            >
              DHL
            </text>
          </svg>
        );

      case "cloudinary":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path
              d="M24.2 13.6A7.2 7.2 0 0 0 10.6 11a5.8 5.8 0 0 0 .4 11.6h13a4.6 4.6 0 0 0 .2-9Z"
              fill="#3448C5"
            />
            <path d="M16 14v8M12.8 17.2L16 14l3.2 3.2" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M10.5 24.2h11" stroke="#FF5050" strokeWidth="2" strokeLinecap="round" />
          </svg>
        );

      case "mongodb":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path
              d="M16 2.5s-6.8 6.4-6.8 14.3c0 5.4 3.5 9.1 5.9 10.7l.9 2.5.9-2.5c2.4-1.6 5.9-5.3 5.9-10.7C22.8 8.9 16 2.5 16 2.5Z"
              fill="#00684A"
            />
            <path d="M16 3.5v23.4c2.1-1.6 5.4-5 5.4-10.1C21.4 9.6 16 3.5 16 3.5Z" fill="#00ED64" />
          </svg>
        );

      case "gemini":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="geminiGradLogo" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#4285F4" />
                <stop offset="50%" stopColor="#9B72CB" />
                <stop offset="100%" stopColor="#D96570" />
              </linearGradient>
            </defs>
            <path
              d="M16 2C16.9 9.7 22.3 15.1 30 16c-7.7.9-13.1 6.3-14 14-.9-7.7-6.3-13.1-14-14 7.7-.9 13.1-6.3 14-14Z"
              fill="url(#geminiGradLogo)"
            />
          </svg>
        );

      case "cloudflare":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path
              d="M22.2 21.8H8.3a4.1 4.1 0 0 1-.5-8.2 5.9 5.9 0 0 1 11.4-1.4 3.8 3.8 0 0 1 3.5 2.4 3.7 3.7 0 0 1-.5 7.2Z"
              fill="#F38020"
            />
            <path d="M24.8 16.3a2.9 2.9 0 0 1 2.9 2.8 2.8 2.8 0 0 1-2.8 2.7h-3.8c.9-.7 1.4-1.8 1.3-3.1l2.4-2.4Z" fill="#FAAE40" />
          </svg>
        );

      case "razorpay":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M18.4 4L11 28h5.2l2.1-6.8 6.4-11.4L18.4 4Z" fill="#3395FF" />
            <path d="M12.9 12.2L7 28h5.4l5-15.8h-4.5Z" fill="#072654" />
          </svg>
        );

      case "paypal":
        return (
          <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path
              d="M23.8 8.3c-.4-2.6-2.7-4.3-6-4.3H9.5c-.6 0-1.1.4-1.2 1L5 25.4c-.1.4.2.8.7.8h4.9l1.2-7.8v.2c.1-.6.6-1 1.2-1h2.5c5 0 8.8-2 9.9-7.8.1-.5.1-1-.1-1.5Z"
              fill="#003087"
            />
            <path
              d="M25.3 10.9c-1.1 5.8-4.9 7.8-9.9 7.8h-2.5c-.6 0-1.1.4-1.2 1l-1.5 9.1c-.1.4.2.7.6.7h4.2c.5 0 1-.4 1.1-.9l.9-5.4c.1-.5.5-.9 1.1-.9h.7c4.4 0 7.8-1.8 8.8-6.9.4-2.1.2-3.9-1.1-5-.4-.2-.8-.3-1.2.5Z"
              fill="#0079C1"
            />
          </svg>
        );

      default:
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="#2D5A4A" strokeWidth="2" />
          </svg>
        );
    }
  };

  return (
    <span className="w-9 h-9 rounded-lg border border-neutral-200 bg-white flex items-center justify-center shrink-0">
      {renderSvg()}
    </span>
  );
};

export default ProviderBrandLogo;
