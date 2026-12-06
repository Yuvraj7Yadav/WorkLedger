require("dotenv").config({ path: "./backend/.env" });
const assert = require("assert");
const nodemailer = require("nodemailer");
const {
    sendOtpEmail,
    sendInvitationEmail,
    sendRejectionNoticeEmail,
    verifySmtpConnection,
    getEmailDeliveryConfig,
    resetTransporterCache,
    getLastSentOtpForTesting,
    getLastSentInvitationForTesting,
    clearEmailHistoryForTesting
} = require("../services/emailService");

async function runSmtpTests() {
    console.log("================================================================================");
    console.log("   TRANSACTIONAL EMAIL SERVICE (BREVO API + SMTP FALLBACK) TESTS");
    console.log("================================================================================");

    const savedEnv = {
        NODE_ENV: process.env.NODE_ENV,
        BREVO_API_KEY: process.env.BREVO_API_KEY,
        GMAIL_RELAY_URL: process.env.GMAIL_RELAY_URL,
        GMAIL_RELAY_SECRET: process.env.GMAIL_RELAY_SECRET,
        SMTP_HOST: process.env.SMTP_HOST,
        SMTP_PORT: process.env.SMTP_PORT,
        SMTP_SECURE: process.env.SMTP_SECURE,
        SMTP_USER: process.env.SMTP_USER,
        SMTP_PASS: process.env.SMTP_PASS,
        EMAIL_FROM: process.env.EMAIL_FROM,
        ALLOW_DEV_EMAIL_SIMULATION: process.env.ALLOW_DEV_EMAIL_SIMULATION
    };
    const originalFetch = global.fetch;
    const originalCreateTransport = nodemailer.createTransport;

    try {
        clearEmailHistoryForTesting();
        resetTransporterCache();
        delete process.env.BREVO_API_KEY;
        delete process.env.GMAIL_RELAY_URL;
        delete process.env.GMAIL_RELAY_SECRET;

        // 1. Check configuration parser
        console.log("\n[TEST 1] Configuration parser behavior");
        const config = getEmailDeliveryConfig();
        console.log("Config detected:", {
            isConfigured: config.isConfigured,
            transportMode: config.transportMode,
            host: config.host,
            port: config.port,
            secure: config.secure,
            hasUser: !!config.user,
            hasPass: !!config.pass
        });
        assert.strictEqual(typeof config.isConfigured, "boolean");
        console.log("✓ getEmailDeliveryConfig() parsed successfully");

        // 2. Missing credentials verification
        console.log("\n[TEST 2] Verify configuration check when all credentials are missing");
        delete process.env.BREVO_API_KEY;
        delete process.env.SMTP_USER;
        delete process.env.SMTP_PASS;
        const verifyRes = await verifySmtpConnection();
        console.log("Verify result without credentials:", verifyRes);
        assert.strictEqual(verifyRes.isConnected, false);
        assert.strictEqual(verifyRes.status, "SMTP_CONFIGURATION_MISSING");
        console.log("✓ Correctly reported SMTP_CONFIGURATION_MISSING without false positives");

        // 3. sendOtpEmail behavior without credentials and without simulation flag
        console.log("\n[TEST 3] sendOtpEmail rejection when email transport is not configured");
        delete process.env.ALLOW_DEV_EMAIL_SIMULATION;
        const sendRes = await sendOtpEmail({
            to: "student.test@example.edu",
            otp: "123456",
            studentName: "Ayesha"
        });
        console.log("Send result without credentials:", sendRes);
        assert.strictEqual(sendRes.success, false);
        assert.strictEqual(sendRes.status, "SMTP_CONFIGURATION_MISSING");
        assert.strictEqual(sendRes.isRealEmail, false);
        console.log("✓ Real email delivery correctly blocked with SMTP_CONFIGURATION_MISSING");

        // 4. sendOtpEmail behavior when simulation is explicitly enabled
        console.log("\n[TEST 4] Explicit simulation fallback for automated unit testing");
        process.env.ALLOW_DEV_EMAIL_SIMULATION = "true";
        const simRes = await sendOtpEmail({
            to: "student.test@example.edu",
            otp: "654321",
            studentName: "Ayesha"
        });
        console.log("Simulation result:", simRes);
        assert.strictEqual(simRes.success, true);
        assert.strictEqual(simRes.status, "DEVELOPMENT_SIMULATION_ONLY");
        assert.strictEqual(simRes.isRealEmail, false);
        console.log("✓ Simulation mode explicitly tagged as DEVELOPMENT_SIMULATION_ONLY");

        delete process.env.ALLOW_DEV_EMAIL_SIMULATION;

        // 5. Brevo HTTPS API configuration & delivery success across all 3 email functions
        console.log("\n[TEST 5] Brevo HTTPS API success across OTP, Invitation, and Rejection emails");
        process.env.NODE_ENV = "production";
        process.env.BREVO_API_KEY = "mock-brevo-key-for-unit-tests";
        process.env.EMAIL_FROM = "WorkLedger Verification <yuvrajyadav85760@gmail.com>";
        // Leave SMTP configured too to verify BREVO_API_KEY takes precedence over blocked SMTP
        process.env.SMTP_USER = "mock-smtp-user";
        process.env.SMTP_PASS = "mock-smtp-pass";

        const apiConfig = getEmailDeliveryConfig();
        assert.strictEqual(apiConfig.isConfigured, true);
        assert.strictEqual(apiConfig.isBrevoApiConfigured, true);
        assert.strictEqual(apiConfig.transportMode, "brevo_api");

        const capturedRequests = [];
        global.fetch = async (url, options) => {
            capturedRequests.push({ url, options });
            return {
                ok: true,
                status: 201,
                headers: { get: () => "application/json" },
                json: async () => ({ messageId: `<brevo-msg-${capturedRequests.length}@smtp-relay.mailin.fr>` })
            };
        };

        const otpApiRes = await sendOtpEmail({
            to: "Tarun.Student@example.edu",
            otp: "482913",
            studentName: "Tarun Jaiswal"
        });
        assert.strictEqual(otpApiRes.success, true);
        assert.strictEqual(otpApiRes.status, "REAL_BREVO_API_EMAIL_SENT");
        assert.strictEqual(otpApiRes.isRealEmail, true);
        assert.strictEqual(getLastSentOtpForTesting("tarun.student@example.edu"), "482913");

        const invApiRes = await sendInvitationEmail({
            to: "employer@example.com",
            recipientName: "Rohini Singh",
            role: "EMPLOYER_ADMIN",
            invitationUrl: "https://workledger-frontend-pink.vercel.app/activate?token=abc",
            companyName: "Acme Corp"
        });
        assert.strictEqual(invApiRes.success, true);
        assert.strictEqual(invApiRes.status, "REAL_BREVO_API_EMAIL_SENT");
        assert.strictEqual(invApiRes.isRealEmail, true);
        assert.ok(getLastSentInvitationForTesting("employer@example.com"));

        const rejApiRes = await sendRejectionNoticeEmail({
            to: "applicant@example.com",
            recipientName: "Applicant One",
            role: "FACULTY_SUPERVISOR",
            rejectionReason: "Domain could not be verified"
        });
        assert.strictEqual(rejApiRes.success, true);
        assert.strictEqual(rejApiRes.status, "REAL_BREVO_API_EMAIL_SENT");
        assert.strictEqual(rejApiRes.isRealEmail, true);

        assert.strictEqual(capturedRequests.length, 3);
        for (const req of capturedRequests) {
            assert.strictEqual(req.url, "https://api.brevo.com/v3/smtp/email");
            assert.strictEqual(req.options.method, "POST");
            assert.strictEqual(req.options.headers["api-key"], "mock-brevo-key-for-unit-tests");
            assert.strictEqual(req.options.headers["Content-Type"], "application/json");
            const body = JSON.parse(req.options.body);
            assert.deepStrictEqual(body.sender, {
                name: "WorkLedger Verification",
                email: "yuvrajyadav85760@gmail.com"
            });
            assert.ok(Array.isArray(body.to) && body.to.length === 1 && body.to[0].email);
            assert.ok(body.subject && body.textContent);
        }
        assert.ok(JSON.parse(capturedRequests[0].options.body).htmlContent.includes("482913"));
        assert.ok(JSON.parse(capturedRequests[1].options.body).htmlContent.includes("https://workledger-frontend-pink.vercel.app/activate?token=abc"));
        console.log("✓ Brevo HTTPS API delivered mocked OTP, Invitation, and Rejection payloads cleanly");

        // 6. Brevo API verifySmtpConnection check
        console.log("\n[TEST 6] verifySmtpConnection via Brevo account endpoint");
        global.fetch = async (url, options) => {
            assert.strictEqual(url, "https://api.brevo.com/v3/account");
            assert.strictEqual(options.method, "GET");
            assert.strictEqual(options.headers["api-key"], "mock-brevo-key-for-unit-tests");
            return { ok: true, status: 200, headers: { get: () => "application/json" } };
        };
        const apiVerifyOk = await verifySmtpConnection();
        assert.strictEqual(apiVerifyOk.isConnected, true);
        assert.strictEqual(apiVerifyOk.status, "REAL_BREVO_API_AUTHENTICATED");
        console.log("✓ Brevo API verification succeeded cleanly");

        // 7. Brevo API failure handling (HTTP 401, HTTP 500, timeout, network error)
        console.log("\n[TEST 7] Brevo HTTPS API failure and timeout handling");
        global.fetch = async () => ({
            ok: false,
            status: 401,
            headers: { get: () => "application/json" },
            json: async () => ({ code: "unauthorized", message: "Key not found" })
        });
        const authFailOtp = await sendOtpEmail({ to: "a@example.edu", otp: "111222", studentName: "Test" });
        assert.strictEqual(authFailOtp.success, false);
        assert.strictEqual(authFailOtp.status, "BREVO_API_AUTHENTICATION_FAILED");
        assert.strictEqual(authFailOtp.isRealEmail, false);

        global.fetch = async () => ({
            ok: false,
            status: 500,
            headers: { get: () => "application/json" },
            json: async () => ({ code: "internal_error", message: "Service unavailable" })
        });
        const invFail = await sendInvitationEmail({
            to: "b@example.com",
            recipientName: "User B",
            role: "FACULTY_SUPERVISOR",
            invitationUrl: "https://workledger-frontend-pink.vercel.app/activate?token=xyz"
        });
        assert.strictEqual(invFail.success, false);
        assert.strictEqual(invFail.status, "BREVO_API_ERROR");
        assert.strictEqual(invFail.isRealEmail, false);

        const timeoutErr = new Error("The operation was aborted");
        timeoutErr.name = "AbortError";
        global.fetch = async () => { throw timeoutErr; };
        const rejTimeout = await sendRejectionNoticeEmail({
            to: "c@example.com",
            recipientName: "User C",
            role: "EMPLOYER_ADMIN",
            rejectionReason: "Incomplete"
        });
        assert.strictEqual(rejTimeout.success, false);
        assert.strictEqual(rejTimeout.status, "BREVO_API_TIMEOUT");
        assert.strictEqual(rejTimeout.isRealEmail, false);

        global.fetch = async () => { throw new Error("ENOTFOUND api.brevo.com"); };
        const netFail = await sendOtpEmail({ to: "d@example.edu", otp: "333444", studentName: "User D" });
        assert.strictEqual(netFail.success, false);
        assert.strictEqual(netFail.status, "BREVO_API_CONNECTION_FAILED");
        assert.strictEqual(netFail.isRealEmail, false);
        console.log("✓ Brevo API HTTP 401, HTTP 500, timeout, and network failures reported accurately");

        // 8. Missing BREVO_API_KEY falls back to Nodemailer SMTP across all 3 functions
        console.log("\n[TEST 8] Missing BREVO_API_KEY falls back cleanly to Nodemailer SMTP");
        delete process.env.BREVO_API_KEY;
        resetTransporterCache();
        process.env.SMTP_HOST = "smtp-relay.brevo.com";
        process.env.SMTP_PORT = "587";
        process.env.SMTP_SECURE = "false";
        process.env.SMTP_USER = "mock-smtp-login";
        process.env.SMTP_PASS = "mock-smtp-key";

        const smtpSent = [];
        nodemailer.createTransport = () => ({
            sendMail: async (mailOptions) => {
                smtpSent.push(mailOptions);
                return { messageId: `<smtp-${smtpSent.length}@local>`, accepted: [mailOptions.to], response: "250 OK" };
            },
            verify: async () => true
        });

        const fallbackConfig = getEmailDeliveryConfig();
        assert.strictEqual(fallbackConfig.transportMode, "smtp");

        const smtpOtp = await sendOtpEmail({ to: "e@example.edu", otp: "555666", studentName: "User E" });
        const smtpInv = await sendInvitationEmail({
            to: "f@example.com",
            recipientName: "User F",
            role: "INDUSTRY_SUPERVISOR",
            invitationUrl: "https://workledger-frontend-pink.vercel.app/activate?token=tok"
        });
        const smtpRej = await sendRejectionNoticeEmail({
            to: "g@example.com",
            recipientName: "User G",
            role: "EMPLOYER_ADMIN",
            rejectionReason: "Invalid"
        });
        assert.strictEqual(smtpOtp.success, true);
        assert.strictEqual(smtpOtp.status, "REAL_SMTP_EMAIL_SENT");
        assert.strictEqual(smtpInv.success, true);
        assert.strictEqual(smtpInv.status, "REAL_SMTP_EMAIL_SENT");
        assert.strictEqual(smtpRej.success, true);
        assert.strictEqual(smtpRej.status, "REAL_SMTP_EMAIL_SENT");
        assert.strictEqual(smtpSent.length, 3);
        console.log("✓ Missing BREVO_API_KEY fell back to Nodemailer SMTP cleanly across all 3 functions");

        // 9. Google Apps Script HTTPS Gmail Relay (Port 443) takes precedence when configured
        console.log("\n[TEST 9] HTTPS Gmail Relay (Port 443) delivery, verification, and error handling");
        process.env.NODE_ENV = "production";
        process.env.GMAIL_RELAY_URL = "https://script.google.com/macros/s/AKfycbTestRelayId123/exec";
        process.env.GMAIL_RELAY_SECRET = "mock-relay-secret-999";
        process.env.BREVO_API_KEY = "mock-brevo-key-under-review";

        const relayConfig = getEmailDeliveryConfig();
        assert.strictEqual(relayConfig.isConfigured, true);
        assert.strictEqual(relayConfig.isGmailRelayConfigured, true);
        assert.strictEqual(relayConfig.transportMode, "gmail_relay");

        const relayPayloads = [];
        global.fetch = async (url, options) => {
            const body = JSON.parse(options.body);
            relayPayloads.push({ url, body });
            return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ ok: true, messageId: `relay-msg-${relayPayloads.length}` })
            };
        };

        const relayPing = await verifySmtpConnection();
        assert.strictEqual(relayPing.isConnected, true);
        assert.strictEqual(relayPing.status, "REAL_GMAIL_RELAY_AUTHENTICATED");
        assert.strictEqual(relayPing.port, 443);

        const relayOtp = await sendOtpEmail({
            to: "nikhil.test@example.edu",
            otp: "192837",
            studentName: "Nikhil Yadav"
        });
        assert.strictEqual(relayOtp.success, true);
        assert.strictEqual(relayOtp.status, "REAL_GMAIL_RELAY_EMAIL_SENT");
        assert.strictEqual(relayOtp.isRealEmail, true);
        assert.strictEqual(relayPayloads[1].body.action, "send");
        assert.strictEqual(relayPayloads[1].body.secret, "mock-relay-secret-999");

        // Reject invalid secret / unauthorized response
        global.fetch = async () => ({
            ok: false,
            status: 401,
            text: async () => JSON.stringify({ ok: false, error: "Unauthorized secret" })
        });
        const relayAuthFail = await sendOtpEmail({ to: "a@example.edu", otp: "111222", studentName: "User A" });
        assert.strictEqual(relayAuthFail.success, false);
        assert.strictEqual(relayAuthFail.status, "GMAIL_RELAY_AUTHENTICATION_FAILED");
        assert.strictEqual(relayAuthFail.isRealEmail, false);

        // Network failure
        global.fetch = async () => { throw new Error("ENOTFOUND script.google.com"); };
        const relayNetFail = await sendOtpEmail({ to: "b@example.edu", otp: "222333", studentName: "User B" });
        assert.strictEqual(relayNetFail.success, false);
        assert.strictEqual(relayNetFail.status, "GMAIL_RELAY_CONNECTION_FAILED");
        assert.strictEqual(relayNetFail.isRealEmail, false);

        console.log("✓ HTTPS Gmail Relay delivery, ping check, and failure handling verified cleanly");

        console.log("\n================================================================================");
        console.log("   ALL BREVO API, GMAIL RELAY & SMTP EMAIL SERVICE TESTS PASSED CLEANLY!");
        console.log("================================================================================\n");
    } finally {
        global.fetch = originalFetch;
        nodemailer.createTransport = originalCreateTransport;
        resetTransporterCache();
        for (const [k, v] of Object.entries(savedEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
}

runSmtpTests().then(() => process.exit(0)).catch(err => {
    console.error("TEST FAILED:", err);
    process.exit(1);
});
