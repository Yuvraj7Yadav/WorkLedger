const nodemailer = require("nodemailer");

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const BREVO_ACCOUNT_URL = "https://api.brevo.com/v3/account";
const BREVO_DEFAULT_FROM = "WorkLedger Verification <yuvrajyadav85760@gmail.com>";
const BREVO_API_TIMEOUT_MS = 15000;
const GMAIL_RELAY_TIMEOUT_MS = 15000;

// In-memory test store for automated testing and auditing
const sentEmailHistory = [];

let cachedTransporter = null;

/**
 * Parses a formatted sender string ("Display Name <email@domain>" or "email@domain")
 * into Brevo-compatible { name, email } fields.
 */
function parseSenderIdentity(fromHeader) {
    const raw = String(fromHeader || BREVO_DEFAULT_FROM).trim();
    const angleMatch = raw.match(/^(.*)<([^<>]+)>$/);
    if (angleMatch) {
        const name = angleMatch[1].trim().replace(/^["']|["']$/g, "").trim();
        const email = angleMatch[2].trim().toLowerCase();
        return { name: name || "WorkLedger Verification", email };
    }
    return {
        name: "WorkLedger Verification",
        email: raw.replace(/^["']|["']$/g, "").trim().toLowerCase()
    };
}

/**
 * Parses and returns email delivery configuration from environment variables
 */
function getEmailDeliveryConfig() {
    const gmailRelayUrlRaw = process.env.GMAIL_RELAY_URL ? process.env.GMAIL_RELAY_URL.trim() : "";
    const gmailRelaySecretRaw = process.env.GMAIL_RELAY_SECRET ? process.env.GMAIL_RELAY_SECRET.trim() : "";
    const isGmailRelayConfigured = Boolean(
        gmailRelayUrlRaw &&
        /^https:\/\/script\.google\.com\/macros\/s\/[^/\s]+\/exec$/i.test(gmailRelayUrlRaw) &&
        gmailRelaySecretRaw
    );

    const brevoApiKeyRaw = process.env.BREVO_API_KEY ? process.env.BREVO_API_KEY.trim() : "";
    const isBrevoApiConfigured = !!(brevoApiKeyRaw && !brevoApiKeyRaw.startsWith("your_"));

    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const user = process.env.SMTP_USER ? process.env.SMTP_USER.trim() : "";
    const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.trim() : "";
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    const isSmtpConfigured = !!(user && pass && user !== "your_sender_account@gmail.com" && pass !== "your_16_char_google_app_password");
    const isConfigured = isGmailRelayConfigured || isBrevoApiConfigured || isSmtpConfigured;

    const defaultFrom = isGmailRelayConfigured
        ? (user ? `WorkLedger Verification <${user}>` : BREVO_DEFAULT_FROM)
        : (isBrevoApiConfigured
            ? BREVO_DEFAULT_FROM
            : (user ? `WorkLedger Verification <${user}>` : "WorkLedger Verification <noreply@workledger.io>"));
    const from = process.env.EMAIL_FROM ? process.env.EMAIL_FROM.trim() : defaultFrom;

    const transportMode = isGmailRelayConfigured
        ? "gmail_relay"
        : (isBrevoApiConfigured ? "brevo_api" : (isSmtpConfigured ? "smtp" : "none"));

    return {
        isConfigured,
        isGmailRelayConfigured,
        isBrevoApiConfigured,
        isSmtpConfigured,
        transportMode,
        gmailRelayUrl: gmailRelayUrlRaw,
        gmailRelaySecret: gmailRelaySecretRaw,
        host,
        port,
        secure,
        user,
        pass,
        from
    };
}

/**
 * Creates or retrieves reusable SMTP transporter
 */
function getOrCreateSmtpTransporter() {
    const config = getEmailDeliveryConfig();

    if (!config.isSmtpConfigured) {
        return null;
    }

    if (!cachedTransporter) {
        cachedTransporter = nodemailer.createTransport({
            host: config.host,
            port: config.port,
            secure: config.secure,
            auth: {
                user: config.user,
                pass: config.pass
            },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 15000
        });
    }

    return cachedTransporter;
}

/**
 * Resets cached transporter (useful after environment updates)
 */
function resetTransporterCache() {
    cachedTransporter = null;
}

/**
 * Sends an email via Brevo's HTTPS Transactional Email API (port 443).
 * Never logs API keys, OTPs, passwords, or email body contents.
 */
async function sendViaBrevoApi({ to, subject, text, html, from }) {
    const apiKey = process.env.BREVO_API_KEY ? process.env.BREVO_API_KEY.trim() : "";
    const normalizedTo = String(to || "").toLowerCase().trim();
    const sender = parseSenderIdentity(from);

    if (!apiKey) {
        return {
            success: false,
            status: "SMTP_CONFIGURATION_MISSING",
            message: "Email service is not configured. Please contact the administrator.",
            recipient: to,
            isRealEmail: false
        };
    }

    if (!sender.email) {
        return {
            success: false,
            status: "BREVO_API_ERROR",
            message: "Sender email address is not configured.",
            error: "Sender email address is missing.",
            recipient: to,
            isRealEmail: false
        };
    }

    const payload = {
        sender: sender.name ? { name: sender.name, email: sender.email } : { email: sender.email },
        to: [{ email: normalizedTo }],
        subject
    };
    if (html) payload.htmlContent = html;
    if (text) payload.textContent = text;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), BREVO_API_TIMEOUT_MS);

    try {
        const response = await fetch(BREVO_API_URL, {
            method: "POST",
            headers: {
                "api-key": apiKey,
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify(payload),
            signal: controller.signal
        });

        let responseBody = null;
        const contentType = response.headers && typeof response.headers.get === "function"
            ? response.headers.get("content-type") || ""
            : "";
        if (contentType.includes("application/json")) {
            responseBody = await response.json().catch(() => null);
        } else {
            const rawText = await response.text().catch(() => "");
            if (rawText) {
                try {
                    responseBody = JSON.parse(rawText);
                } catch {
                    responseBody = { message: rawText.slice(0, 200) };
                }
            }
        }

        if (!response.ok) {
            const safeProviderDetail = responseBody && (responseBody.message || responseBody.code)
                ? `${responseBody.code ? `${responseBody.code}: ` : ""}${responseBody.message || ""}`.trim()
                : `HTTP ${response.status}`;
            const isAuthError = response.status === 401 || response.status === 403;

            console.error(`[BREVO API ERROR] Delivery failed with HTTP ${response.status}: ${safeProviderDetail}`);

            return {
                success: false,
                status: isAuthError ? "BREVO_API_AUTHENTICATION_FAILED" : "BREVO_API_ERROR",
                message: "We could not send your verification email. Please try again later.",
                error: safeProviderDetail,
                recipient: to,
                isRealEmail: false
            };
        }

        return {
            success: true,
            status: "REAL_BREVO_API_EMAIL_SENT",
            messageId: responseBody && responseBody.messageId ? responseBody.messageId : null,
            recipient: to,
            accepted: [normalizedTo],
            response: "201 Brevo API accepted",
            isRealEmail: true
        };
    } catch (err) {
        const isTimeout = err && err.name === "AbortError";
        const errMsg = isTimeout
            ? `Brevo API request timed out after ${BREVO_API_TIMEOUT_MS}ms`
            : (err && err.message ? err.message : "Brevo API connection error");

        console.error(`[BREVO API ERROR] ${errMsg}`);

        return {
            success: false,
            status: isTimeout ? "BREVO_API_TIMEOUT" : "BREVO_API_CONNECTION_FAILED",
            message: "We could not send your verification email. Please try again later.",
            error: errMsg,
            recipient: to,
            isRealEmail: false
        };
    } finally {
        clearTimeout(timeoutId);
    }
}

/**
 * Posts a JSON payload to the Google Apps Script HTTPS Web App relay and normalizes the response.
 */
async function postJsonToGmailRelay({ relayUrl, payload, timeoutMs }) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(relayUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify(payload),
            signal: controller.signal
        });

        let responseBody = null;
        if (typeof response.text === "function") {
            const rawText = await response.text().catch(() => "");
            if (rawText) {
                try {
                    responseBody = JSON.parse(rawText);
                } catch {
                    responseBody = null;
                }
            }
        } else if (typeof response.json === "function") {
            responseBody = await response.json().catch(() => null);
        }

        if (!response.ok || !responseBody || responseBody.ok !== true) {
            const safeReason = responseBody && (responseBody.error || responseBody.message)
                ? String(responseBody.error || responseBody.message).slice(0, 180)
                : `HTTP ${response.status || "INVALID_RESPONSE"}`;
            const isAuthError = response.status === 401 || response.status === 403 || /unauthorized|forbidden|secret/i.test(safeReason);
            return {
                ok: false,
                status: isAuthError ? "GMAIL_RELAY_AUTHENTICATION_FAILED" : "GMAIL_RELAY_ERROR",
                error: safeReason
            };
        }

        return { ok: true, responseBody };
    } catch (err) {
        const isTimeout = err && err.name === "AbortError";
        const errMsg = isTimeout
            ? `Gmail Relay request timed out after ${timeoutMs}ms`
            : (err && err.message ? err.message : "Gmail Relay connection error");
        return {
            ok: false,
            status: isTimeout ? "GMAIL_RELAY_TIMEOUT" : "GMAIL_RELAY_CONNECTION_FAILED",
            error: errMsg
        };
    } finally {
        clearTimeout(timeoutId);
    }
}

/**
 * Sends an email via a Google Apps Script HTTPS Web App relay (port 443).
 * Never logs relay URLs, secrets, OTPs, or email body contents.
 */
async function sendViaGmailRelay({ to, subject, text, html, from, config }) {
    const relayUrl = config?.gmailRelayUrl;
    const relaySecret = config?.gmailRelaySecret;
    const normalizedTo = String(to || "").toLowerCase().trim();
    const sender = parseSenderIdentity(from);

    if (!relayUrl || !relaySecret) {
        return {
            success: false,
            status: "SMTP_CONFIGURATION_MISSING",
            message: "Email service is not configured. Please contact the administrator.",
            recipient: to,
            isRealEmail: false
        };
    }

    const res = await postJsonToGmailRelay({
        relayUrl,
        timeoutMs: GMAIL_RELAY_TIMEOUT_MS,
        payload: {
            secret: relaySecret,
            action: "send",
            to: normalizedTo,
            subject,
            text: text || "",
            html: html || "",
            senderName: sender.name || "WorkLedger Verification"
        }
    });

    if (!res.ok) {
        console.error(`[GMAIL RELAY ERROR] ${res.error}`);
        return {
            success: false,
            status: res.status,
            message: "We could not send your verification email. Please try again later.",
            error: res.error,
            recipient: to,
            isRealEmail: false
        };
    }

    return {
        success: true,
        status: "REAL_GMAIL_RELAY_EMAIL_SENT",
        messageId: res.responseBody.messageId || `gmail-relay-${Date.now()}`,
        recipient: to,
        accepted: [normalizedTo],
        response: "200 Gmail Relay accepted",
        isRealEmail: true
    };
}

/**
 * Dispatches an email via Google Apps Script HTTPS Gmail Relay (when GMAIL_RELAY_URL is configured),
 * Brevo HTTPS API (when BREVO_API_KEY is configured), or Nodemailer SMTP fallback.
 */
async function dispatchRealEmail({ to, subject, text, html, config }) {
    if (config.isGmailRelayConfigured) {
        return sendViaGmailRelay({ to, subject, text, html, from: config.from, config });
    }

    if (config.isBrevoApiConfigured) {
        return sendViaBrevoApi({ to, subject, text, html, from: config.from });
    }

    if (config.isSmtpConfigured) {
        try {
            const transporter = getOrCreateSmtpTransporter();
            const info = await transporter.sendMail({
                from: config.from,
                to: String(to || "").toLowerCase().trim(),
                subject,
                text,
                ...(html ? { html } : {})
            });
            return {
                success: true,
                status: "REAL_SMTP_EMAIL_SENT",
                messageId: info.messageId,
                recipient: to,
                accepted: info.accepted,
                response: info.response,
                isRealEmail: true
            };
        } catch (err) {
            console.error("[SMTP ERROR] Failed to deliver real email:", err.message);

            const isAuthError = err.code === "EAUTH" || (err.message && (err.message.includes("Invalid login") || err.message.includes("Username and Password not accepted")));
            return {
                success: false,
                status: isAuthError ? "SMTP_AUTHENTICATION_FAILED" : "SMTP_CONNECTION_FAILED",
                message: isAuthError
                    ? "SMTP authentication failed. Please verify your SMTP credentials."
                    : "We could not send your verification email. Please try again later.",
                error: err.message,
                recipient: to,
                isRealEmail: false
            };
        }
    }

    return {
        success: false,
        status: "SMTP_CONFIGURATION_MISSING",
        message: "Email service is not configured. Please contact the administrator.",
        recipient: to,
        isRealEmail: false
    };
}

/**
 * Verifies transactional email connectivity (Brevo HTTPS API or SMTP)
 * @returns {Promise<{ isConnected: boolean, status: string, error?: string, host?: string, user?: string }>}
 */
async function verifySmtpConnection() {
    const config = getEmailDeliveryConfig();

    if (config.isGmailRelayConfigured) {
        const res = await postJsonToGmailRelay({
            relayUrl: config.gmailRelayUrl,
            timeoutMs: 10000,
            payload: {
                secret: config.gmailRelaySecret,
                action: "ping"
            }
        });
        if (!res.ok) {
            return {
                isConnected: false,
                status: res.status,
                error: `Gmail Relay verification failed: ${res.error}`
            };
        }
        return {
            isConnected: true,
            status: "REAL_GMAIL_RELAY_AUTHENTICATED",
            provider: "gmail_relay",
            host: "script.google.com",
            port: 443
        };
    }

    if (config.isBrevoApiConfigured) {
        const apiKey = process.env.BREVO_API_KEY.trim();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch(BREVO_ACCOUNT_URL, {
                method: "GET",
                headers: {
                    "api-key": apiKey,
                    "Accept": "application/json"
                },
                signal: controller.signal
            });
            if (!response.ok) {
                return {
                    isConnected: false,
                    status: (response.status === 401 || response.status === 403)
                        ? "BREVO_API_AUTHENTICATION_FAILED"
                        : "BREVO_API_ERROR",
                    error: `Brevo API verification failed with HTTP ${response.status}.`
                };
            }
            return {
                isConnected: true,
                status: "REAL_BREVO_API_AUTHENTICATED",
                provider: "brevo_api",
                host: "api.brevo.com",
                port: 443
            };
        } catch (err) {
            const isTimeout = err && err.name === "AbortError";
            return {
                isConnected: false,
                status: isTimeout ? "BREVO_API_TIMEOUT" : "BREVO_API_CONNECTION_FAILED",
                error: isTimeout ? "Brevo API verification timed out." : `Brevo API connection failed: ${err.message}`
            };
        } finally {
            clearTimeout(timeoutId);
        }
    }

    if (!config.isSmtpConfigured) {
        return {
            isConnected: false,
            status: "SMTP_CONFIGURATION_MISSING",
            error: "Email credentials are not configured (BREVO_API_KEY or SMTP_USER/SMTP_PASS are required)."
        };
    }

    try {
        const transporter = getOrCreateSmtpTransporter();
        await transporter.verify();
        return {
            isConnected: true,
            status: "REAL_SMTP_AUTHENTICATED",
            host: config.host,
            port: config.port,
            user: config.user
        };
    } catch (err) {
        console.error("[SMTP VERIFY ERROR]:", err.message);
        const isAuthError = err.code === "EAUTH" || (err.message && (err.message.includes("Invalid login") || err.message.includes("Username and Password not accepted")));
        const isConnError = ["ESOCKET", "ECONNECTION", "ETIMEDOUT", "ENOTFOUND"].includes(err.code);

        return {
            isConnected: false,
            status: isAuthError ? "SMTP_AUTHENTICATION_FAILED" : (isConnError ? "SMTP_CONNECTION_FAILED" : "SMTP_FAILURE"),
            error: isAuthError
                ? "SMTP authentication failed: Invalid login credentials."
                : `SMTP connection failed: ${err.message}`
        };
    }
}

/**
 * Generates WorkLedger branded HTML verification email
 */
function generateOtpHtmlTemplate({ otp, to, studentName }) {
    const greetingName = studentName ? ` ${studentName}` : "";
    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>WorkLedger Verification Code</title>
  <style>
    body {
      margin: 0;
      padding: 0;
      background-color: #101D2C;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #FFFFFF;
    }
    .wrapper {
      width: 100%;
      table-layout: fixed;
      background-color: #101D2C;
      padding: 40px 0;
    }
    .container {
      max-width: 520px;
      margin: 0 auto;
      background-color: #18232F;
      border: 1px solid #293746;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
    }
    .header {
      background-color: #141c25;
      padding: 28px 32px;
      border-bottom: 1px solid #293746;
      text-align: center;
    }
    .logo-text {
      font-size: 24px;
      font-weight: 800;
      color: #FFFFFF;
      letter-spacing: -0.5px;
    }
    .logo-accent {
      color: #55D6D0;
    }
    .slogan {
      display: block;
      font-size: 11px;
      font-weight: 700;
      color: #16A99C;
      text-transform: uppercase;
      letter-spacing: 2px;
      margin-top: 4px;
    }
    .content {
      padding: 32px;
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      background-color: rgba(22, 169, 156, 0.15);
      border: 1px solid #16A99C;
      color: #55D6D0;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      border-radius: 20px;
      margin-bottom: 16px;
    }
    h2 {
      font-size: 20px;
      font-weight: 700;
      color: #FFFFFF;
      margin: 0 0 12px 0;
    }
    p {
      font-size: 14px;
      line-height: 1.6;
      color: #A8BBCB;
      margin: 0 0 20px 0;
    }
    .otp-box {
      background-color: #101D2C;
      border: 1px solid #FF7900;
      border-radius: 12px;
      padding: 20px;
      text-align: center;
      margin: 24px 0;
    }
    .otp-code {
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace;
      font-size: 38px;
      font-weight: 800;
      letter-spacing: 8px;
      color: #FF7900;
      margin: 0;
    }
    .expiry {
      font-size: 12px;
      color: #FF8F33;
      margin-top: 8px;
      font-weight: 600;
    }
    .notice {
      background-color: rgba(255, 121, 0, 0.08);
      border-left: 3px solid #FF7900;
      padding: 12px 16px;
      border-radius: 0 8px 8px 0;
      font-size: 12px;
      color: #A8BBCB;
      margin: 20px 0;
    }
    .footer {
      background-color: #141c25;
      padding: 20px 32px;
      border-top: 1px solid #293746;
      text-align: center;
      font-size: 11px;
      color: #6C7D93;
    }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="container">
      <div class="header">
        <div class="logo-text">Work<span class="logo-accent">Ledger</span></div>
        <span class="slogan">Verified Work. Earned Credit.</span>
      </div>
      <div class="content">
        <div class="badge">Student Registration Verification</div>
        <h2>Verify Your University Email</h2>
        <p>Hello${greetingName},</p>
        <p>A verification OTP was requested for your WorkLedger student registration. Enter the 6-digit code below to unlock your verified academic profile:</p>

        <div class="otp-box">
          <div class="otp-code">${otp}</div>
          <div class="expiry">Expires in 5 minutes</div>
        </div>

        <div class="notice">
          <strong>Security Note:</strong> Never share this verification code with anyone. WorkLedger administrators will never ask for your code.
        </div>

        <p style="font-size: 12px; color: #6C7D93;">
          If you did not request this verification code, please ignore this email. An account cannot be registered without this one-time code.
        </p>
      </div>
      <div class="footer">
        WorkLedger &bull; National Education Policy (NEP 2020) Workplace Apprenticeship System<br>
        This automated notification was sent to ${to}.
      </div>
    </div>
  </div>
</body>
</html>
    `.trim();
}

/**
 * Builds email options for dispatch
 */
function buildMailOptions({ to, otp, studentName, from }) {
    const htmlContent = generateOtpHtmlTemplate({ otp, to, studentName });
    const textContent = `
WorkLedger — Verified Work. Earned Credit.
STUDENT REGISTRATION VERIFICATION

Hello${studentName ? ` ${studentName}` : ""},

A verification OTP was requested for your WorkLedger student registration.
Your one-time verification code is: ${otp}

This code expires in 5 minutes.
If you did not request this verification, please ignore this email.

WorkLedger Student Verification Team
Sent to: ${to}
    `.trim();

    return {
        from,
        to: to.toLowerCase().trim(),
        subject: `WorkLedger Student Verification OTP: ${otp}`,
        text: textContent,
        html: htmlContent
    };
}

/**
 * Sends a one-time verification code to a student's email address
 * Strictly differentiates real SMTP delivery from simulation and missing configuration
 *
 * @param {Object} params
 * @param {string} params.to - Recipient email address
 * @param {string} params.otp - 6-digit numeric OTP
 * @param {string} [params.studentName] - Optional student name for personalized greeting
 * @returns {Promise<Object>}
 */
async function sendOtpEmail({ to, otp, studentName }) {
    if (!to || !otp) {
        throw new Error("Recipient email and OTP are required to dispatch verification email.");
    }

    const config = getEmailDeliveryConfig();

    // Case 1: Real email transport configured (Brevo HTTPS API or SMTP)
    if (config.isConfigured) {
        const mailOptions = buildMailOptions({ to, otp, studentName, from: config.from });
        const result = await dispatchRealEmail({
            to: mailOptions.to,
            subject: mailOptions.subject,
            text: mailOptions.text,
            html: mailOptions.html,
            config
        });

        if (result.success) {
            sentEmailHistory.push({
                to: mailOptions.to,
                otp,
                sentAt: new Date(),
                messageId: result.messageId,
                status: result.status
            });
        }

        return result;
    }

    // Case 2: Email transport credentials missing, but development simulation explicitly enabled (e.g. for offline test suite)
    if (process.env.ALLOW_DEV_EMAIL_SIMULATION === "true") {
        const fallbackTransporter = nodemailer.createTransport({ jsonTransport: true });
        const mailOptions = buildMailOptions({ to, otp, studentName, from: config.from });
        const info = await fallbackTransporter.sendMail(mailOptions);

        sentEmailHistory.push({
            to: to.toLowerCase().trim(),
            otp,
            sentAt: new Date(),
            messageId: info.messageId,
            status: "DEVELOPMENT_SIMULATION_ONLY"
        });

        return {
            success: true,
            status: "DEVELOPMENT_SIMULATION_ONLY",
            messageId: info.messageId,
            recipient: to,
            isRealEmail: false,
            message: "Development simulation only: email was not delivered to real inbox."
        };
    }

    // Case 3: Credentials missing and real delivery expected
    return {
        success: false,
        status: "SMTP_CONFIGURATION_MISSING",
        message: "Email service is not configured. Please contact the administrator.",
        recipient: to,
        isRealEmail: false
    };
}

/**
 * Sends an Account Activation & Invitation Email to an approved Employer or Staff applicant
 *
 * @param {object} params
 * @param {string} params.to - Recipient email address
 * @param {string} params.recipientName - Name of the approved applicant
 * @param {string} params.role - Approved role (e.g. EMPLOYER_ADMIN, FACULTY_SUPERVISOR)
 * @param {string} params.invitationUrl - Full activation URL with secure token
 * @param {string} [params.companyName] - Company name (if employer)
 * @returns {Promise<{ success: boolean, status: string, messageId?: string, isRealEmail: boolean }>}
 */
async function sendInvitationEmail({ to, recipientName, role, invitationUrl, companyName }) {
    const config = getEmailDeliveryConfig();
    const roleLabels = {
        EMPLOYER_ADMIN: "Employer Administrator",
        INDUSTRY_SUPERVISOR: "Industry Supervisor",
        FACULTY_SUPERVISOR: "Faculty Supervisor",
        INTERNSHIP_COORDINATOR: "Internship Coordinator"
    };
    const roleDisplay = roleLabels[role] || role;

    const subject = `WorkLedger Account Invitation — Access Approved (${roleDisplay})`;

    const textContent = `
Hello ${recipientName || "Applicant"},

Your access request for WorkLedger has been reviewed and APPROVED by institutional administration!

Role: ${roleDisplay}
${companyName ? `Organization: ${companyName}\n` : ""}Email: ${to}

To activate your account and establish your secure password, please click the link below (valid for 48 hours):
${invitationUrl}

If you did not request this account, please disregard this email.

Best regards,
WorkLedger Institutional Administration
Verified Work. Earned Credit.
`.trim();

    const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b131e; color: #e2e8f0; margin: 0; padding: 20px; }
    .container { max-width: 580px; margin: 0 auto; background-color: #101d2c; border: 1px solid #1e293b; border-radius: 12px; overflow: hidden; }
    .header { background: linear-gradient(135deg, #101d2c 0%, #1e293b 100%); padding: 28px 24px; text-align: center; border-bottom: 1px solid #1e293b; }
    .title { color: #ffffff; font-size: 22px; font-weight: 800; margin: 0; }
    .title span { color: #55D6D0; }
    .subtitle { color: #16A99C; font-size: 10px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; margin-top: 6px; }
    .body { padding: 32px 24px; }
    .badge { display: inline-block; padding: 6px 14px; background: rgba(85, 214, 208, 0.15); border: 1px solid #55D6D0; color: #55D6D0; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 20px; }
    .cta-btn { display: inline-block; padding: 14px 28px; background: #0284c7; color: #ffffff !important; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 15px; margin: 24px 0; }
    .footer { padding: 20px 24px; background-color: #0d1723; border-top: 1px solid #1e293b; text-align: center; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="title">Work<span>Ledger</span></div>
      <div class="subtitle">Verified Work. Earned Credit.</div>
    </div>
    <div class="body">
      <div class="badge">ACCESS APPROVED</div>
      <h2 style="color: #ffffff; margin-top: 0;">Welcome to WorkLedger</h2>
      <p style="color: #cbd5e1; font-size: 14px; line-height: 1.6;">
        Hello <strong>${recipientName || "Applicant"}</strong>,<br><br>
        Your application for access to WorkLedger has been verified and approved by the institutional administration team.
      </p>
      <div style="background: #18232f; border: 1px solid #293746; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <p style="margin: 4px 0; font-size: 13px; color: #94a3b8;">Approved Role: <strong style="color: #55D6D0;">${roleDisplay}</strong></p>
        ${companyName ? `<p style="margin: 4px 0; font-size: 13px; color: #94a3b8;">Organization: <strong style="color: #ffffff;">${companyName}</strong></p>` : ""}
        <p style="margin: 4px 0; font-size: 13px; color: #94a3b8;">Authorized Email: <strong style="color: #ffffff;">${to}</strong></p>
      </div>
      <p style="color: #cbd5e1; font-size: 14px; line-height: 1.6;">
        To activate your account and set up your confidential password, please click the button below. This activation link expires in <strong>48 hours</strong> and can only be used once.
      </p>
      <div style="text-align: center;">
        <a href="${invitationUrl}" class="cta-btn">Activate Account &amp; Set Password &rarr;</a>
      </div>
      <p style="color: #64748b; font-size: 11px; word-break: break-all;">
        Or paste this link into your browser: <br>${invitationUrl}
      </p>
    </div>
    <div class="footer">
      WorkLedger &bull; Higher Education Internship &amp; Academic Credit Management &bull; Automated Security Dispatch
    </div>
  </div>
</body>
</html>
`.trim();

    sentEmailHistory.push({
        to: to.toLowerCase().trim(),
        type: "INVITATION",
        role,
        invitationUrl,
        sentAt: new Date()
    });

    const isTestEnv = process.env.NODE_ENV === "test";
    const isDevEnv = process.env.NODE_ENV !== "production";

    if (config.isConfigured) {
        const result = await dispatchRealEmail({
            to,
            subject,
            text: textContent,
            html: htmlContent,
            config
        });

        if (result.success) {
            return {
                success: true,
                status: result.status,
                messageId: result.messageId,
                recipient: to,
                isRealEmail: true
            };
        }

        if (config.isBrevoApiConfigured || (!isDevEnv && !isTestEnv)) {
            return {
                success: false,
                status: config.isBrevoApiConfigured ? result.status : "SMTP_DISPATCH_ERROR",
                error: result.error,
                recipient: to,
                isRealEmail: false
            };
        }
    }

    if (isDevEnv || isTestEnv) {
        const simulatedTransporter = nodemailer.createTransport({ jsonTransport: true });
        const info = await simulatedTransporter.sendMail({
            from: config.from,
            to,
            subject,
            text: textContent,
            html: htmlContent
        });

        return {
            success: true,
            status: "DEVELOPMENT_SIMULATION_ONLY",
            messageId: info.messageId,
            recipient: to,
            isRealEmail: false,
            message: "Simulation mode active; email recorded for local inspection."
        };
    }

    return {
        success: false,
        status: "SMTP_CONFIGURATION_MISSING",
        message: "Email service is not configured. Please contact the administrator.",
        recipient: to,
        isRealEmail: false
    };
}

/**
 * Sends a Rejection Notice Email to an applicant whose request was declined
 */
async function sendRejectionNoticeEmail({ to, recipientName, role, rejectionReason, companyName }) {
    const config = getEmailDeliveryConfig();
    const roleLabels = {
        EMPLOYER_ADMIN: "Employer Administrator",
        INDUSTRY_SUPERVISOR: "Industry Supervisor",
        FACULTY_SUPERVISOR: "Faculty Supervisor"
    };
    const roleDisplay = roleLabels[role] || role;
    const subject = `WorkLedger Access Request Update`;

    const textContent = `
Hello ${recipientName || "Applicant"},

Thank you for your interest in WorkLedger.

After reviewing your access request for ${roleDisplay}${companyName ? ` (${companyName})` : ""}, our institutional administrative team was unable to approve the request at this time.

Reason / Feedback:
${rejectionReason || "Requirements not met or organizational credentials could not be verified."}

If you believe this decision was made in error or wish to submit additional verification, please contact the institutional administration desk.

Best regards,
WorkLedger Institutional Administration
`.trim();

    sentEmailHistory.push({
        to: to.toLowerCase().trim(),
        type: "REJECTION",
        role,
        rejectionReason,
        sentAt: new Date()
    });

    const isTestEnv = process.env.NODE_ENV === "test";
    const isDevEnv = process.env.NODE_ENV !== "production";

    if (config.isConfigured) {
        const result = await dispatchRealEmail({
            to,
            subject,
            text: textContent,
            config
        });

        if (result.success) {
            return {
                success: true,
                status: result.status,
                messageId: result.messageId,
                recipient: to,
                isRealEmail: true
            };
        }

        if (config.isBrevoApiConfigured || (!isDevEnv && !isTestEnv)) {
            return {
                success: false,
                status: result.status,
                error: result.error,
                recipient: to,
                isRealEmail: false
            };
        }
    }

    if (isDevEnv || isTestEnv) {
        return {
            success: true,
            status: "DEVELOPMENT_SIMULATION_ONLY",
            recipient: to,
            isRealEmail: false
        };
    }

    return {
        success: false,
        status: "SMTP_CONFIGURATION_MISSING",
        recipient: to,
        isRealEmail: false
    };
}

/**
 * Helper for tests to inspect the latest sent OTP for a given email
 */
function getLastSentOtpForTesting(email) {
    const target = email.toLowerCase().trim();
    const matches = sentEmailHistory.filter(h => h.to === target && h.otp);
    return matches.length > 0 ? matches[matches.length - 1].otp : null;
}

/**
 * Helper for tests to inspect the latest sent invitation for a given email
 */
function getLastSentInvitationForTesting(email) {
    const target = email.toLowerCase().trim();
    const matches = sentEmailHistory.filter(h => h.to === target && h.type === "INVITATION");
    return matches.length > 0 ? matches[matches.length - 1] : null;
}

/**
 * Clears the test email history
 */
function clearEmailHistoryForTesting() {
    sentEmailHistory.length = 0;
}

module.exports = {
    sendOtpEmail,
    sendInvitationEmail,
    sendRejectionNoticeEmail,
    verifySmtpConnection,
    getEmailDeliveryConfig,
    resetTransporterCache,
    getLastSentOtpForTesting,
    getLastSentInvitationForTesting,
    clearEmailHistoryForTesting
};
