const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const EmployerAccessRequest = require("../models/EmployerAccessRequest");
const StaffAccessRequest = require("../models/StaffAccessRequest");
const AccountInvitation = require("../models/AccountInvitation");
const { sendInvitationEmail, sendRejectionNoticeEmail } = require("../services/emailService");

/**
 * Normalizes the frontend base URL without a trailing slash.
 */
function buildFrontendBaseUrl() {
    return (process.env.FRONTEND_URL || process.env.CLIENT_URL || "http://localhost:3000")
        .trim()
        .replace(/\/+$/, "");
}

/**
 * Extracts normalized recipient and role metadata from an access request document.
 */
function extractRequestContact(requestDoc, requestType) {
    const isEmployer = requestType === "EMPLOYER";
    return {
        isEmployer,
        email: isEmployer ? requestDoc.officialEmail : requestDoc.institutionalEmail,
        recipientName: isEmployer ? requestDoc.contactPersonName : requestDoc.fullName,
        targetRole: isEmployer ? "EMPLOYER_ADMIN" : requestDoc.requestedRole
    };
}

/**
 * Builds AccountInvitation metadata from an access request document.
 */
function buildInvitationMetadata(requestDoc, isEmployer, recipientName) {
    return {
        fullName: recipientName,
        name: recipientName,
        companyName: isEmployer ? requestDoc.companyName : undefined,
        website: isEmployer ? requestDoc.website : undefined,
        description: isEmployer ? requestDoc.description : undefined,
        department: isEmployer ? requestDoc.companyName : requestDoc.department,
        designation: !isEmployer ? requestDoc.designation : undefined,
        phone: requestDoc.phone,
        employeeId: requestDoc.employeeId
    };
}

/**
 * Returns a concise, secret-free error summary when email delivery fails.
 */
function sanitizeEmailError(emailResult) {
    if (emailResult && emailResult.success === true) {
        return null;
    }

    const rawReason =
        (emailResult && (emailResult.error || emailResult.message || emailResult.status)) ||
        "Email delivery failed.";

    const scrubbed = String(rawReason)
        .replace(/xkeysib-[A-Za-z0-9._-]+/gi, "[REDACTED]")
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
        .replace(/api-key\s*[:=]\s*[^\s,;]+/gi, "api-key=[REDACTED]")
        .replace(/([?&]token=)[^&\s]+/gi, "$1[REDACTED]")
        .replace(/(\btoken=)[^\s,;]+/gi, "$1[REDACTED]")
        .replace(/\s+/g, " ")
        .trim();

    if (!scrubbed) {
        return "Email delivery failed.";
    }

    return scrubbed.length > 200 ? `${scrubbed.slice(0, 197)}...` : scrubbed;
}

/**
 * GET /api/admin/access-requests
 * Retrieves all employer and staff access requests with optional status filtering
 */
async function getAllAccessRequests(req, res) {
    try {
        const { status } = req.query;
        const filter = {};
        if (status && ["PENDING", "APPROVED", "REJECTED"].includes(status.toUpperCase())) {
            filter.status = status.toUpperCase();
        }

        const [employerRequests, staffRequests, pendingEmpCount, pendingStaffCount] = await Promise.all([
            EmployerAccessRequest.find(filter)
                .sort({ createdAt: -1 })
                .populate("reviewedBy", "name email role uid")
                .populate("activatedUserId", "name email role uid")
                .lean(),
            StaffAccessRequest.find(filter)
                .sort({ createdAt: -1 })
                .populate("reviewedBy", "name email role uid")
                .populate("activatedUserId", "name email role uid")
                .lean(),
            EmployerAccessRequest.countDocuments({ status: "PENDING" }),
            StaffAccessRequest.countDocuments({ status: "PENDING" })
        ]);

        return res.status(200).json({
            success: true,
            counts: {
                pendingEmployers: pendingEmpCount,
                pendingStaff: pendingStaffCount,
                totalPending: pendingEmpCount + pendingStaffCount
            },
            employerRequests,
            staffRequests
        });
    } catch (error) {
        console.error("getAllAccessRequests error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch access requests.",
            error: error.message
        });
    }
}

/**
 * Finds an access request by ID across both Employer and Staff collections
 */
async function findRequestById(id) {
    let reqDoc = await EmployerAccessRequest.findById(id);
    let type = "EMPLOYER";
    if (!reqDoc) {
        reqDoc = await StaffAccessRequest.findById(id);
        type = "STAFF";
    }
    return reqDoc ? { doc: reqDoc, type } : null;
}

/**
 * Issues a fresh single-use invitation token, invalidates prior unused tokens,
 * persists request token metadata, and dispatches the activation email.
 */
async function issueFreshInvitation({ requestDoc, requestType, adminUserId, nextStatus, extraMetadata = {} }) {
    const { isEmployer, email, recipientName, targetRole } = extractRequestContact(requestDoc, requestType);

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours validity

    // Invalidate any prior active invitations for this request
    await AccountInvitation.updateMany(
        { requestId: requestDoc._id, isUsed: false },
        { $set: { isUsed: true, usedAt: new Date() } }
    );

    const invitation = await AccountInvitation.create({
        email,
        role: targetRole,
        tokenHash,
        requestType,
        requestId: requestDoc._id,
        metadata: {
            ...buildInvitationMetadata(requestDoc, isEmployer, recipientName),
            ...extraMetadata
        },
        expiresAt,
        isUsed: false,
        invitedBy: adminUserId
    });

    if (nextStatus) {
        requestDoc.status = nextStatus;
        requestDoc.reviewedBy = adminUserId;
        requestDoc.reviewedAt = new Date();
    }
    requestDoc.invitationTokenHash = tokenHash;
    requestDoc.invitationExpiresAt = expiresAt;
    await requestDoc.save();

    const invitationUrl = `${buildFrontendBaseUrl()}/activate?token=${rawToken}`;
    const emailResult = await sendInvitationEmail({
        to: email,
        recipientName,
        role: targetRole,
        invitationUrl,
        companyName: isEmployer ? requestDoc.companyName : extraMetadata.companyName
    });

    const emailSent = Boolean(emailResult && emailResult.success === true);
    const emailDeliveryStatus = (emailResult && emailResult.status) || (emailSent ? "SENT" : "EMAIL_DELIVERY_FAILED");
    const emailError = emailSent ? null : sanitizeEmailError(emailResult);

    return {
        email,
        invitation,
        emailSent,
        emailDeliveryStatus,
        emailError
    };
}

/**
 * PATCH /api/admin/access-requests/:id/approve
 * Approves an access request, generates a secure single-use invitation token, and dispatches activation email
 */
async function approveAccessRequest(req, res) {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid access request ID."
            });
        }

        const found = await findRequestById(id);

        if (!found) {
            return res.status(404).json({
                success: false,
                message: "Access request not found."
            });
        }

        const { doc: requestDoc, type: requestType } = found;

        if (requestDoc.status === "APPROVED") {
            return res.status(400).json({
                success: false,
                message: "This request has already been approved."
            });
        }

        if (requestDoc.status === "REJECTED") {
            return res.status(400).json({
                success: false,
                message: "Cannot approve a request that has already been rejected."
            });
        }

        const issued = await issueFreshInvitation({
            requestDoc,
            requestType,
            adminUserId: req.user._id,
            nextStatus: "APPROVED"
        });

        const payload = {
            success: true,
            message: issued.emailSent
                ? `Access request approved successfully. Activation invitation has been sent to ${issued.email}.`
                : `Access request approved, but the activation email could not be delivered to ${issued.email}.`,
            status: "APPROVED",
            invitationId: issued.invitation._id,
            emailSent: issued.emailSent,
            emailDeliveryStatus: issued.emailDeliveryStatus
        };

        if (!issued.emailSent && issued.emailError) {
            payload.emailError = issued.emailError;
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error("approveAccessRequest error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Failed to approve access request.",
            error: error.message
        });
    }
}

/**
 * PATCH /api/admin/access-requests/:id/reject
 * Rejects an access request and records the required rejection reason
 */
async function rejectAccessRequest(req, res) {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid access request ID."
            });
        }

        const { rejectionReason } = req.body;

        const trimmedReason = (rejectionReason || "").trim();
        if (!trimmedReason || trimmedReason.length < 3) {
            return res.status(400).json({
                success: false,
                message: "Validation Error: A meaningful rejection reason (at least 3 characters) is required."
            });
        }

        const found = await findRequestById(id);
        if (!found) {
            return res.status(404).json({
                success: false,
                message: "Access request not found."
            });
        }

        const { doc: requestDoc, type: requestType } = found;

        if (requestDoc.status === "REJECTED") {
            return res.status(400).json({
                success: false,
                message: "This request has already been rejected."
            });
        }

        requestDoc.status = "REJECTED";
        requestDoc.rejectionReason = trimmedReason;
        requestDoc.reviewedBy = req.user._id;
        requestDoc.reviewedAt = new Date();
        await requestDoc.save();

        const { isEmployer, email, recipientName, targetRole } = extractRequestContact(requestDoc, requestType);

        // Dispatch polite notification email
        const emailResult = await sendRejectionNoticeEmail({
            to: email,
            recipientName,
            role: targetRole,
            rejectionReason: trimmedReason,
            companyName: isEmployer ? requestDoc.companyName : undefined
        });

        const emailSent = Boolean(emailResult && emailResult.success === true);
        const emailDeliveryStatus = (emailResult && emailResult.status) || (emailSent ? "SENT" : "EMAIL_DELIVERY_FAILED");
        const emailError = emailSent ? null : sanitizeEmailError(emailResult);

        const payload = {
            success: true,
            message: emailSent
                ? `Access request rejected successfully. Notification email has been sent to ${email}.`
                : `Access request rejected, but the rejection notification email could not be delivered to ${email}.`,
            status: "REJECTED",
            rejectionReason: trimmedReason,
            emailSent,
            emailDeliveryStatus
        };

        if (!emailSent && emailError) {
            payload.emailError = emailError;
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error("rejectAccessRequest error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Failed to reject access request.",
            error: error.message
        });
    }
}

/**
 * POST /api/admin/access-requests/:id/resend-invitation
 * Admin-only endpoint to invalidate previous unused invitation tokens, generate a fresh
 * single-use 48h invitation token, and resend the activation email for an APPROVED unactivated request.
 * Never returns or logs raw invitation tokens or activation URLs.
 */
async function resendAccessRequestInvitation(req, res) {
    try {
        if (!req.user || req.user.role !== "ADMIN") {
            return res.status(403).json({
                success: false,
                message: "Access Denied: Only Administrators may resend activation invitations."
            });
        }

        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid access request ID."
            });
        }

        const found = await findRequestById(id);
        if (!found) {
            return res.status(404).json({
                success: false,
                message: "Access request not found."
            });
        }

        const { doc: requestDoc, type: requestType } = found;

        if (requestDoc.status !== "APPROVED") {
            return res.status(400).json({
                success: false,
                message: "Only approved access requests can receive a resent activation invitation."
            });
        }

        const { email } = extractRequestContact(requestDoc, requestType);

        if (requestDoc.activatedUserId) {
            return res.status(409).json({
                success: false,
                message: "This account has already been activated and cannot receive a new invitation."
            });
        }

        const [consumedInvitation, existingUser] = await Promise.all([
            AccountInvitation.findOne({ requestId: requestDoc._id, createdUser: { $ne: null } })
                .select("_id")
                .lean(),
            User.findOne({ email: String(email || "").toLowerCase().trim() })
                .select("_id passwordHash")
                .lean()
        ]);

        if (consumedInvitation || (existingUser && existingUser.passwordHash)) {
            return res.status(409).json({
                success: false,
                message: "This account has already been activated and cannot receive a new invitation."
            });
        }

        const issued = await issueFreshInvitation({
            requestDoc,
            requestType,
            adminUserId: req.user._id,
            nextStatus: null
        });

        const payload = {
            success: issued.emailSent,
            message: issued.emailSent
                ? `A fresh activation invitation has been sent to ${issued.email}.`
                : `Failed to resend activation invitation email to ${issued.email}.`,
            status: requestDoc.status,
            invitationId: issued.invitation._id,
            emailSent: issued.emailSent,
            emailDeliveryStatus: issued.emailDeliveryStatus
        };

        if (!issued.emailSent && issued.emailError) {
            payload.emailError = issued.emailError;
        }

        return res.status(issued.emailSent ? 200 : 502).json(payload);
    } catch (error) {
        console.error("resendAccessRequestInvitation error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Failed to resend activation invitation.",
            error: error.message
        });
    }
}

module.exports = {
    getAllAccessRequests,
    approveAccessRequest,
    rejectAccessRequest,
    resendAccessRequestInvitation,
    issueFreshInvitation
};
