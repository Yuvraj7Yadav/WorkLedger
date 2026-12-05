"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";

/**
 * Resolves the public verification URL for a certificate without hardcoding localhost
 * or leaking verification data to third-party QR services.
 */
export function resolveVerificationUrl(certificate) {
  const certificateNumber =
    typeof certificate === "string"
      ? certificate
      : certificate?.certificateNumber || "";

  const configuredBase = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  const runtimeOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin.replace(/\/+$/, "")
      : "";

  const baseUrl = configuredBase || runtimeOrigin;
  if (baseUrl && certificateNumber) {
    return `${baseUrl}/verify-certificate/${encodeURIComponent(certificateNumber)}`;
  }

  if (certificate && typeof certificate === "object" && certificate.metadata?.verificationUrl) {
    return certificate.metadata.verificationUrl;
  }

  return certificateNumber ? `/verify-certificate/${encodeURIComponent(certificateNumber)}` : "";
}

/**
 * Locally generates a scannable QR code data URL for a certificate's public verification URL.
 */
export default function LocalCertificateQr({ certificate, size = 160 }) {
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [error, setError] = useState("");
  const verificationUrl = resolveVerificationUrl(certificate);
  const certificateNumber =
    typeof certificate === "string"
      ? certificate
      : certificate?.certificateNumber || "Certificate";

  useEffect(() => {
    let cancelled = false;

    async function generateQr() {
      if (!verificationUrl) {
        setQrDataUrl("");
        setError("Verification URL unavailable.");
        return;
      }
      setError("");
      try {
        const dataUrl = await QRCode.toDataURL(verificationUrl, {
          width: size,
          margin: 1,
          errorCorrectionLevel: "M",
          color: {
            dark: "#0f172a",
            light: "#ffffff",
          },
        });
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      } catch {
        if (!cancelled) {
          setQrDataUrl("");
          setError("Unable to generate QR code locally.");
        }
      }
    }

    generateQr();
    return () => {
      cancelled = true;
    };
  }, [verificationUrl, size]);

  if (error) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center p-3 text-center text-[11px] font-medium text-rose-600 bg-rose-50 rounded-lg border border-rose-200"
      >
        {error}
      </div>
    );
  }

  if (!qrDataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center text-[11px] text-slate-500 bg-slate-100 rounded-lg animate-pulse"
      >
        Generating QR...
      </div>
    );
  }

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={qrDataUrl}
      alt={`Local verification QR code for ${certificateNumber}`}
      width={size}
      height={size}
      className="block mx-auto"
      data-qr-source="local"
      data-verification-url={verificationUrl}
    />
  );
}
