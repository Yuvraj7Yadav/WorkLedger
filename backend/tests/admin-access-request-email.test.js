const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const mongoose = require("mongoose");

const { generateToken } = require("../utils/jwt");

async function runAdminAccessRequestEmailTests() {
    console.log("================================================================================");
    console.log("   ADMIN ACCESS REQUEST EMAIL DELIVERY UX & SECURE RESEND INVITATION TESTS");
    console.log("================================================================================");

    const controllerPath = require.resolve("../controllers/adminAccessRequestController");
    const routesPath = require.resolve("../routes/adminRoutes");
    const authMiddlewarePath = require.resolve("../middleware/auth");
    const employerModelPath = require.resolve("../models/EmployerAccessRequest");
    const staffModelPath = require.resolve("../models/StaffAccessRequest");
    const invitationModelPath = require.resolve("../models/AccountInvitation");
    const userModelPath = require.resolve("../models/User");
    const emailServicePath = require.resolve("../services/emailService");

    // Save original module cache entries and env
    const originalCache = {
        controller: require.cache[controllerPath],
        routes: require.cache[routesPath],
        auth: require.cache[authMiddlewarePath],
        employer: require.cache[employerModelPath],
        staff: require.cache[staffModelPath],
        invitation: require.cache[invitationModelPath],
        user: require.cache[userModelPath],
        email: require.cache[emailServicePath]
    };
    const originalFrontendUrl = process.env.FRONTEND_URL;
    const originalJwtSecret = process.env.JWT_SECRET;
    process.env.FRONTEND_URL = "https://workledger.example";
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-unit-suite";

    // In-memory mock stores and call logs
    const store = {
        employers: new Map(),
        staff: new Map(),
        invitations: [],
        users: new Map(),
        updateManyCalls: [],
        inviteEmailBehavior: async ({ to }) => ({
            success: true,
            status: "REAL_BREVO_API_SENT",
            recipient: to,
            isRealEmail: true
        }),
        rejectEmailBehavior: async ({ to }) => ({
            success: true,
            status: "REAL_BREVO_API_SENT",
            recipient: to,
            isRealEmail: true
        }),
        dispatchedInvitations: [],
        dispatchedRejections: []
    };

    function createDocRecord(collectionMap, data) {
        const doc = {
            ...data,
            _id: data._id || new mongoose.Types.ObjectId(),
            saveCalls: 0,
            async save() {
                this.saveCalls += 1;
                collectionMap.set(String(this._id), this);
                return this;
            }
        };
        collectionMap.set(String(doc._id), doc);
        return doc;
    }

    const mockEmployerModel = {
        async findById(id) {
            return store.employers.get(String(id)) || null;
        },
        find: () => ({
            sort: () => ({
                populate: () => ({
                    populate: () => ({
                        lean: async () => Array.from(store.employers.values())
                    })
                })
            })
        }),
        countDocuments: async () => 0
    };

    const mockStaffModel = {
        async findById(id) {
            return store.staff.get(String(id)) || null;
        },
        find: () => ({
            sort: () => ({
                populate: () => ({
                    populate: () => ({
                        lean: async () => Array.from(store.staff.values())
                    })
                })
            })
        }),
        countDocuments: async () => 0
    };

    const mockInvitationModel = {
        async updateMany(filter, update) {
            store.updateManyCalls.push({ filter, update });
            let modifiedCount = 0;
            for (const inv of store.invitations) {
                if (String(inv.requestId) === String(filter.requestId) && inv.isUsed === filter.isUsed) {
                    Object.assign(inv, update.$set);
                    modifiedCount += 1;
                }
            }
            return { modifiedCount };
        },
        async create(doc) {
            const record = {
                _id: new mongoose.Types.ObjectId(),
                createdUser: null,
                ...doc
            };
            store.invitations.push(record);
            return record;
        },
        findOne(query) {
            return {
                select() {
                    return {
                        async lean() {
                            return store.invitations.find((inv) => {
                                const matchesReq = String(inv.requestId) === String(query.requestId);
                                const hasCreatedUser = query.createdUser && query.createdUser.$ne === null
                                    ? inv.createdUser !== null && inv.createdUser !== undefined
                                    : true;
                                return matchesReq && hasCreatedUser;
                            }) || null;
                        }
                    };
                }
            };
        }
    };

    const mockUserModel = {
        async findById(id) {
            return store.users.get(String(id)) || null;
        },
        findOne(query) {
            return {
                select() {
                    return {
                        async lean() {
                            const emailKey = String(query.email || "").toLowerCase().trim();
                            for (const user of store.users.values()) {
                                if (String(user.email || "").toLowerCase().trim() === emailKey) {
                                    return user;
                                }
                            }
                            return null;
                        }
                    };
                }
            };
        }
    };

    const mockEmailService = {
        async sendInvitationEmail(payload) {
            store.dispatchedInvitations.push(payload);
            return store.inviteEmailBehavior(payload);
        },
        async sendRejectionNoticeEmail(payload) {
            store.dispatchedRejections.push(payload);
            return store.rejectEmailBehavior(payload);
        }
    };

    function createMockRes() {
        const res = {
            statusCode: 200,
            body: null,
            status(code) {
                this.statusCode = code;
                return this;
            },
            json(data) {
                this.body = data;
                return this;
            }
        };
        return res;
    }

    try {
        // Seed require.cache with mocked dependencies cleanly
        delete require.cache[controllerPath];
        delete require.cache[routesPath];
        delete require.cache[authMiddlewarePath];

        require.cache[employerModelPath] = { id: employerModelPath, filename: employerModelPath, loaded: true, exports: mockEmployerModel };
        require.cache[staffModelPath] = { id: staffModelPath, filename: staffModelPath, loaded: true, exports: mockStaffModel };
        require.cache[invitationModelPath] = { id: invitationModelPath, filename: invitationModelPath, loaded: true, exports: mockInvitationModel };
        require.cache[userModelPath] = { id: userModelPath, filename: userModelPath, loaded: true, exports: mockUserModel };
        require.cache[emailServicePath] = { id: emailServicePath, filename: emailServicePath, loaded: true, exports: mockEmailService };

        const controller = require("../controllers/adminAccessRequestController");
        const adminRoutes = require("../routes/adminRoutes");

        const adminUser = {
            _id: new mongoose.Types.ObjectId(),
            email: "admin@workledger.test",
            role: "ADMIN",
            isActive: true,
            accountStatus: "ACTIVE"
        };
        const studentUser = {
            _id: new mongoose.Types.ObjectId(),
            email: "student@workledger.test",
            role: "STUDENT",
            isActive: true,
            accountStatus: "ACTIVE"
        };
        const employerUser = {
            _id: new mongoose.Types.ObjectId(),
            email: "emp-user@workledger.test",
            role: "EMPLOYER_ADMIN",
            isActive: true,
            accountStatus: "ACTIVE"
        };
        store.users.set(String(adminUser._id), adminUser);
        store.users.set(String(studentUser._id), studentUser);
        store.users.set(String(employerUser._id), employerUser);

        // [TEST 1] approveAccessRequest reports emailSent=true on email success
        console.log("\n[TEST 1] approveAccessRequest returns emailSent=true when invitation email succeeds");
        const empReq1 = createDocRecord(store.employers, {
            companyName: "Acme Robotics",
            officialEmail: "hr@acmerobotics.test",
            contactPersonName: "Priya Sharma",
            status: "PENDING"
        });
        const res1 = createMockRes();
        await controller.approveAccessRequest({ params: { id: String(empReq1._id) }, user: adminUser }, res1);
        assert.strictEqual(res1.statusCode, 200);
        assert.strictEqual(res1.body.success, true);
        assert.strictEqual(res1.body.status, "APPROVED");
        assert.strictEqual(res1.body.emailSent, true);
        assert.strictEqual(res1.body.emailDeliveryStatus, "REAL_BREVO_API_SENT");
        assert.strictEqual(res1.body.emailError, undefined);
        assert.strictEqual(res1.body.invitationUrl, undefined, "Approval must NEVER return invitationUrl");
        assert.strictEqual(res1.body.rawToken, undefined, "Approval must NEVER return rawToken");
        assert.strictEqual(res1.body.token, undefined, "Approval must NEVER return token");
        assert.ok(res1.body.invitationId, "Approval should return invitationId");
        assert.ok(res1.body.message.includes("sent to hr@acmerobotics.test"));
        const empDispatched = store.dispatchedInvitations[store.dispatchedInvitations.length - 1];
        const empTokenMatch = empDispatched.invitationUrl.match(/\/activate\?token=([a-f0-9]{64})$/);
        assert.ok(empTokenMatch, "Email dispatch should still contain 64-char hex token internally");
        assert.ok(!JSON.stringify(res1.body).includes(empTokenMatch[1]), "Raw approval token must not appear anywhere in response");
        console.log("PASS: Approval success state returned accurately without exposing raw token or invitationUrl.");

        // [TEST 2] approveAccessRequest reports emailSent=false & sanitized error when invitation delivery fails
        console.log("\n[TEST 2] approveAccessRequest returns emailSent=false and sanitized emailError on delivery failure");
        store.inviteEmailBehavior = async () => ({
            success: false,
            status: "BREVO_API_AUTHENTICATION_FAILED",
            error: "Brevo API HTTP 401: api-key=xkeysib-supersecret-12345 failed for https://workledger.example/activate?token=abcraw999"
        });
        const staffReq1 = createDocRecord(store.staff, {
            fullName: "Dr. Meera Nair",
            institutionalEmail: "meera.nair@uni.test",
            requestedRole: "FACULTY_SUPERVISOR",
            department: "CSE",
            status: "PENDING"
        });
        const res2 = createMockRes();
        await controller.approveAccessRequest({ params: { id: String(staffReq1._id) }, user: adminUser }, res2);
        assert.strictEqual(res2.statusCode, 200);
        assert.strictEqual(res2.body.success, true);
        assert.strictEqual(res2.body.status, "APPROVED");
        assert.strictEqual(res2.body.emailSent, false);
        assert.strictEqual(res2.body.emailDeliveryStatus, "BREVO_API_AUTHENTICATION_FAILED");
        assert.strictEqual(res2.body.invitationUrl, undefined, "Approval failure response must NEVER return invitationUrl");
        assert.strictEqual(res2.body.rawToken, undefined, "Approval failure response must NEVER return rawToken");
        assert.strictEqual(res2.body.token, undefined, "Approval failure response must NEVER return token");
        assert.ok(res2.body.message.includes("could not be delivered"), "Message must warn email failed");
        assert.ok(!res2.body.message.includes("has been sent"), "Message must not falsely claim sent");
        assert.ok(res2.body.emailError, "Sanitized emailError should be present");
        assert.ok(!res2.body.emailError.includes("xkeysib-supersecret"), "API key must be redacted");
        assert.ok(!res2.body.emailError.includes("abcraw999"), "Raw token query param must be redacted");
        const staffDispatched = store.dispatchedInvitations[store.dispatchedInvitations.length - 1];
        const staffTokenMatch = staffDispatched.invitationUrl.match(/\/activate\?token=([a-f0-9]{64})$/);
        assert.ok(staffTokenMatch, "Internal email dispatch should still receive 64-char hex token");
        assert.ok(!JSON.stringify(res2.body).includes(staffTokenMatch[1]), "Raw approval token must not appear anywhere in response");
        console.log("PASS: Approval warning and secret-redacted emailError returned accurately.");

        // [TEST 3] rejectAccessRequest reports emailSent=true on success and emailSent=false on failure
        console.log("\n[TEST 3] rejectAccessRequest accurately reflects rejection email delivery status");
        const rejReq1 = createDocRecord(store.employers, {
            companyName: "Unverified Co",
            officialEmail: "info@unverified.test",
            contactPersonName: "Alex",
            status: "PENDING"
        });
        const res3a = createMockRes();
        await controller.rejectAccessRequest({
            params: { id: String(rejReq1._id) },
            body: { rejectionReason: "Incomplete company domain registration details." },
            user: adminUser
        }, res3a);
        assert.strictEqual(res3a.statusCode, 200);
        assert.strictEqual(res3a.body.emailSent, true);
        assert.strictEqual(res3a.body.emailDeliveryStatus, "REAL_BREVO_API_SENT");
        assert.ok(res3a.body.message.includes("has been sent"));

        store.rejectEmailBehavior = async () => ({
            success: false,
            status: "BREVO_API_TIMEOUT",
            error: "Brevo HTTPS request timed out after 10000ms"
        });
        const rejReq2 = createDocRecord(store.staff, {
            fullName: "External Applicant",
            institutionalEmail: "ext@uni.test",
            requestedRole: "INDUSTRY_SUPERVISOR",
            department: "ECE",
            status: "PENDING"
        });
        const res3b = createMockRes();
        await controller.rejectAccessRequest({
            params: { id: String(rejReq2._id) },
            body: { rejectionReason: "Could not verify supervisor employee ID." },
            user: adminUser
        }, res3b);
        assert.strictEqual(res3b.statusCode, 200);
        assert.strictEqual(res3b.body.emailSent, false);
        assert.strictEqual(res3b.body.emailDeliveryStatus, "BREVO_API_TIMEOUT");
        assert.ok(res3b.body.message.includes("could not be delivered"));
        assert.strictEqual(res3b.body.emailError, "Brevo HTTPS request timed out after 10000ms");
        console.log("PASS: Rejection email success and failure states reported accurately.");

        // [TEST 4] resendAccessRequestInvitation security rules (PENDING, REJECTED, activatedUserId, consumed user)
        console.log("\n[TEST 4] resendAccessRequestInvitation enforces APPROVED-only and unactivated guards");
        const pendingReq = createDocRecord(store.employers, {
            companyName: "Pending Org",
            officialEmail: "pending@org.test",
            contactPersonName: "Sam",
            status: "PENDING"
        });
        const resPending = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(pendingReq._id) }, user: adminUser }, resPending);
        assert.strictEqual(resPending.statusCode, 400);

        const resRejected = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(rejReq1._id) }, user: adminUser }, resRejected);
        assert.strictEqual(resRejected.statusCode, 400);

        const activatedReq = createDocRecord(store.staff, {
            fullName: "Already Active",
            institutionalEmail: "active.staff@uni.test",
            requestedRole: "INDUSTRY_SUPERVISOR",
            status: "APPROVED",
            activatedUserId: new mongoose.Types.ObjectId()
        });
        const resActivated = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(activatedReq._id) }, user: adminUser }, resActivated);
        assert.strictEqual(resActivated.statusCode, 409);

        // Also guard if User with passwordHash already exists for that email even if activatedUserId was unset
        const preExistingUserReq = createDocRecord(store.employers, {
            companyName: "Already Signed Up",
            officialEmail: "already@active.test",
            contactPersonName: "Taylor",
            status: "APPROVED"
        });
        store.users.set("active-user-hash", {
            _id: new mongoose.Types.ObjectId(),
            email: "already@active.test",
            passwordHash: "$2a$10$hashedvalue",
            role: "EMPLOYER_ADMIN",
            isActive: true
        });
        const resExistingUser = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(preExistingUserReq._id) }, user: adminUser }, resExistingUser);
        assert.strictEqual(resExistingUser.statusCode, 409);

        // Non-ADMIN defense-in-depth controller check
        const resNonAdminCtrl = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(staffReq1._id) }, user: studentUser }, resNonAdminCtrl);
        assert.strictEqual(resNonAdminCtrl.statusCode, 403);
        console.log("PASS: State guards (400 PENDING/REJECTED, 409 already-activated, 403 non-admin) enforced.");

        // [TEST 5] resendAccessRequestInvitation invalidates prior unused tokens, creates fresh 48h token, never exposes token
        console.log("\n[TEST 5] resendAccessRequestInvitation invalidates old token, sets 48h expiry, hides rawToken");
        const oldInvCountBefore = store.invitations.filter(
            (i) => String(i.requestId) === String(staffReq1._id) && i.isUsed === false
        ).length;
        assert.strictEqual(oldInvCountBefore, 1, "Initial failed-email approval left 1 unused invitation");
        const oldTokenHash = staffReq1.invitationTokenHash;

        // Capture console output to verify raw token / activation URL is never logged
        const loggedMessages = [];
        const origLog = console.log;
        const origInfo = console.info;
        const origWarn = console.warn;
        const origError = console.error;
        console.log = (...args) => loggedMessages.push(args.join(" "));
        console.info = (...args) => loggedMessages.push(args.join(" "));
        console.warn = (...args) => loggedMessages.push(args.join(" "));
        console.error = (...args) => loggedMessages.push(args.join(" "));

        store.inviteEmailBehavior = async ({ to }) => ({
            success: true,
            status: "REAL_BREVO_API_SENT",
            recipient: to,
            isRealEmail: true
        });

        let resResendOk;
        try {
            resResendOk = createMockRes();
            await controller.resendAccessRequestInvitation({ params: { id: String(staffReq1._id) }, user: adminUser }, resResendOk);
        } finally {
            console.log = origLog;
            console.info = origInfo;
            console.warn = origWarn;
            console.error = origError;
        }

        assert.strictEqual(resResendOk.statusCode, 200);
        assert.strictEqual(resResendOk.body.success, true);
        assert.strictEqual(resResendOk.body.emailSent, true);
        assert.strictEqual(resResendOk.body.emailDeliveryStatus, "REAL_BREVO_API_SENT");
        assert.strictEqual(resResendOk.body.invitationUrl, undefined, "Resend must NEVER return invitationUrl");
        assert.strictEqual(resResendOk.body.rawToken, undefined, "Resend must NEVER return rawToken");
        assert.strictEqual(resResendOk.body.token, undefined, "Resend must NEVER return token");

        const sentPayload = store.dispatchedInvitations[store.dispatchedInvitations.length - 1];
        assert.strictEqual(sentPayload.to, "meera.nair@uni.test");
        const tokenMatch = sentPayload.invitationUrl.match(/\/activate\?token=([a-f0-9]{64})$/);
        assert.ok(tokenMatch, "Dispatched invitationUrl must include 64-char hex rawToken");
        const dispatchedRawToken = tokenMatch[1];
        const expectedHash = crypto.createHash("sha256").update(dispatchedRawToken).digest("hex");

        assert.notStrictEqual(expectedHash, oldTokenHash, "New tokenHash must rotate old tokenHash");
        assert.strictEqual(staffReq1.invitationTokenHash, expectedHash);
        const expiryHours = (new Date(staffReq1.invitationExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60);
        assert.ok(expiryHours > 47.9 && expiryHours <= 48.05, "Expiry must be ~48 hours from resend");

        const unusedNow = store.invitations.filter(
            (i) => String(i.requestId) === String(staffReq1._id) && i.isUsed === false
        );
        assert.strictEqual(unusedNow.length, 1, "Only the fresh invitation should remain unused");
        assert.strictEqual(unusedNow[0].tokenHash, expectedHash);

        const serializedResponse = JSON.stringify(resResendOk.body);
        assert.ok(!serializedResponse.includes(dispatchedRawToken), "Raw token must not appear in response body");
        assert.ok(!loggedMessages.join("\n").includes(dispatchedRawToken), "Raw token must not appear in server logs");
        console.log("PASS: Old token invalidated, fresh 48h token issued & dispatched, raw token absent from response/logs.");

        // [TEST 6] resendAccessRequestInvitation returns HTTP 502 and emailSent=false when email delivery fails
        console.log("\n[TEST 6] resendAccessRequestInvitation returns HTTP 502 when email delivery fails");
        store.inviteEmailBehavior = async () => ({
            success: false,
            status: "BREVO_API_ERROR",
            error: "Brevo API HTTP 503 service unavailable"
        });
        const resResendFail = createMockRes();
        await controller.resendAccessRequestInvitation({ params: { id: String(staffReq1._id) }, user: adminUser }, resResendFail);
        assert.strictEqual(resResendFail.statusCode, 502);
        assert.strictEqual(resResendFail.body.success, false);
        assert.strictEqual(resResendFail.body.emailSent, false);
        assert.strictEqual(resResendFail.body.emailDeliveryStatus, "BREVO_API_ERROR");
        assert.strictEqual(resResendFail.body.emailError, "Brevo API HTTP 503 service unavailable");
        assert.strictEqual(resResendFail.body.invitationUrl, undefined);
        console.log("PASS: Delivery failure returns HTTP 502 with emailSent=false and sanitized emailError.");

        // [TEST 7] Express RBAC check on POST /api/admin/access-requests/:id/resend-invitation
        console.log("\n[TEST 7] Express adminRoutes RBAC restricts resend endpoint strictly to ADMIN");
        const app = express();
        app.use(express.json());
        app.use("/api/admin", adminRoutes);

        const server = await new Promise((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
        try {
            const port = server.address().port;
            const requestRoute = (jwt) =>
                new Promise((resolve, reject) => {
                    const req = http.request(
                        {
                            hostname: "127.0.0.1",
                            port,
                            path: `/api/admin/access-requests/${String(staffReq1._id)}/resend-invitation`,
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                                ...(jwt ? { Authorization: `Bearer ${jwt}` } : {})
                            }
                        },
                        (res) => {
                            let raw = "";
                            res.on("data", (chunk) => { raw += chunk; });
                            res.on("end", () => {
                                resolve({ status: res.statusCode, body: JSON.parse(raw) });
                            });
                        }
                    );
                    req.on("error", reject);
                    req.write("{}");
                    req.end();
                });

            const unauthResp = await requestRoute(null);
            assert.strictEqual(unauthResp.status, 401);

            const studentToken = generateToken(studentUser);
            const studentResp = await requestRoute(studentToken);
            assert.strictEqual(studentResp.status, 403);

            const employerToken = generateToken(employerUser);
            const employerResp = await requestRoute(employerToken);
            assert.strictEqual(employerResp.status, 403);

            store.inviteEmailBehavior = async ({ to }) => ({
                success: true,
                status: "REAL_BREVO_API_SENT",
                recipient: to,
                isRealEmail: true
            });
            const adminToken = generateToken(adminUser);
            const adminResp = await requestRoute(adminToken);
            assert.strictEqual(adminResp.status, 200);
            assert.strictEqual(adminResp.body.emailSent, true);
            assert.strictEqual(adminResp.body.invitationUrl, undefined);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
        console.log("PASS: Router RBAC returns 401 unauthenticated, 403 for non-ADMIN roles, and 200 for ADMIN.");

        // [TEST 8] Frontend copy & UI warning/resend wiring assertions
        console.log("\n[TEST 8] Verify frontend signup clarification copy and admin warning/resend UX");
        const signupSource = fs.readFileSync(path.join(__dirname, "../../frontend/app/signup/page.js"), "utf8");
        const adminPageSource = fs.readFileSync(path.join(__dirname, "../../frontend/app/admin/page.js"), "utf8");

        const expectedSignupCopy = "Your request has been submitted. No OTP is sent at this stage. After Admin approval, you will receive an account activation link by email.";
        const occurrences = signupSource.split(expectedSignupCopy).length - 1;
        assert.strictEqual(occurrences, 2, "Both Employer and Staff signup confirmation screens must show the clarification copy");

        assert.ok(adminPageSource.includes("res?.emailSent === false"), "Admin UI must explicitly branch on emailSent === false");
        assert.ok(
            adminPageSource.includes("Access request approved, but the activation email could not be delivered."),
            "Admin UI must render exact approval email failure warning"
        );
        assert.ok(
            adminPageSource.includes("Access request rejected, but the rejection notification email could not be delivered."),
            "Admin UI must render rejection email failure warning"
        );
        assert.ok(
            adminPageSource.includes("/api/admin/access-requests/${requestId}/resend-invitation"),
            "Admin UI must call the resend-invitation endpoint"
        );
        assert.ok(
            adminPageSource.includes('req.status === "APPROVED" && !req.activatedUserId') && adminPageSource.includes("Resend Invite"),
            "Admin UI must render Resend Invite button for APPROVED unactivated requests"
        );
        console.log("PASS: Frontend signup copy and admin warning/resend handlers verified.");

        console.log("\n================================================================================");
        console.log("   ALL ADMIN ACCESS REQUEST EMAIL & RESEND TESTS PASSED SUCCESSFULLY!");
        console.log("================================================================================");
    } finally {
        // Restore require.cache and env
        for (const [key, modPath] of [
            ["controller", controllerPath],
            ["routes", routesPath],
            ["auth", authMiddlewarePath],
            ["employer", employerModelPath],
            ["staff", staffModelPath],
            ["invitation", invitationModelPath],
            ["user", userModelPath],
            ["email", emailServicePath]
        ]) {
            if (originalCache[key]) {
                require.cache[modPath] = originalCache[key];
            } else {
                delete require.cache[modPath];
            }
        }
        if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = originalFrontendUrl;
        if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalJwtSecret;
    }
}

runAdminAccessRequestEmailTests().catch((err) => {
    console.error("\n[TEST SUITE FAILURE]:", err);
    process.exit(1);
});
