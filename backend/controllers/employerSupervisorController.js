const User = require("../models/User");
const Employer = require("../models/Employer");
const Agreement = require("../models/Agreement");
const AuditEntry = require("../models/AuditEntry");
const StaffAccessRequest = require("../models/StaffAccessRequest");
const AccountInvitation = require("../models/AccountInvitation");
const { issueFreshInvitation } = require("./adminAccessRequestController");
const {
    assignIndustrySupervisorToCompany,
    unlinkIndustrySupervisorFromCompany,
    assignIndustrySupervisorToAgreement
} = require("../utils/supervisorScope");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function findOwnedEmployer(userId) {
    return Employer.findOne({ primaryAdminId: userId, isActive: { $ne: false } });
}

/**
 * GET /api/employer/supervisors
 * Returns the authenticated Employer Admin's company profile, assigned Industry Supervisors,
 * unlinked active Industry Supervisors available to link, and pending supervisor invitations.
 */
async function getMyCompanySupervisors(req, res) {
    try {
        const employer = await findOwnedEmployer(req.user._id);
        if (!employer) {
            return res.status(404).json({
                success: false,
                message: "Employer organization profile not found for your account."
            });
        }

        const activeFilter = {
            role: "INDUSTRY_SUPERVISOR",
            isActive: true,
            accountStatus: { $nin: ["PENDING_APPROVAL", "SUSPENDED", "REJECTED"] }
        };

        const [assignedSupervisors, availableSupervisors, pendingInvites] = await Promise.all([
            User.find({ ...activeFilter, employerId: employer._id })
                .select("_id name email uid department employerId isActive accountStatus")
                .sort({ name: 1 })
                .lean(),
            User.find({ ...activeFilter, employerId: null })
                .select("_id name email uid department employerId isActive accountStatus")
                .sort({ name: 1 })
                .lean(),
            AccountInvitation.find({
                role: "INDUSTRY_SUPERVISOR",
                isUsed: false,
                expiresAt: { $gt: new Date() },
                "metadata.employerId": employer._id.toString()
            })
                .select("_id email metadata createdAt expiresAt")
                .sort({ createdAt: -1 })
                .lean()
        ]);

        return res.status(200).json({
            success: true,
            employer: {
                _id: employer._id,
                organisationName: employer.organisationName || employer.companyName,
                verificationStatus: employer.verificationStatus
            },
            assignedSupervisors,
            availableSupervisors,
            pendingInvites
        });
    } catch (error) {
        console.error("getMyCompanySupervisors error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to load company industry supervisors.",
            error: error.message
        });
    }
}

/**
 * POST /api/employer/supervisors/invite
 * Verified Employer Admin invites an Industry Supervisor pre-bound to their company.
 */
async function inviteCompanySupervisor(req, res) {
    try {
        const employer = await findOwnedEmployer(req.user._id);
        if (!employer) {
            return res.status(404).json({
                success: false,
                message: "Employer organization profile not found for your account."
            });
        }

        if (employer.verificationStatus !== "VERIFIED") {
            return res.status(403).json({
                success: false,
                message: "Your employer organization must be verified before inviting Industry Supervisors."
            });
        }

        const { fullName, email, department, designation, phone, employeeId } = req.body || {};
        const trimmedName = String(fullName || "").trim();
        const normalizedEmail = String(email || "").toLowerCase().trim();

        if (trimmedName.length < 2) {
            return res.status(400).json({
                success: false,
                message: "Validation Error: Supervisor full name must be at least 2 characters."
            });
        }

        if (!EMAIL_REGEX.test(normalizedEmail)) {
            return res.status(400).json({
                success: false,
                message: "Validation Error: Please provide a valid work email address."
            });
        }

        const existingUser = await User.findOne({ email: normalizedEmail }).select("_id role name employerId");
        if (existingUser) {
            const extraHint =
                existingUser.role === "INDUSTRY_SUPERVISOR" && !existingUser.employerId
                    ? " You can assign this existing Industry Supervisor directly from the available supervisors list."
                    : "";
            return res.status(409).json({
                success: false,
                message: `An account with email ${normalizedEmail} already exists.${extraHint}`
            });
        }

        const companyLabel = employer.organisationName || employer.companyName || "Partner Organization";
        const supervisorDept = String(department || companyLabel).trim();

        let requestDoc = await StaffAccessRequest.findOne({
            institutionalEmail: normalizedEmail,
            requestedRole: "INDUSTRY_SUPERVISOR"
        }).sort({ createdAt: -1 });

        if (!requestDoc) {
            requestDoc = await StaffAccessRequest.create({
                fullName: trimmedName,
                institutionalEmail: normalizedEmail,
                requestedRole: "INDUSTRY_SUPERVISOR",
                department: supervisorDept,
                designation: String(designation || "Industry Supervisor").trim(),
                phone: String(phone || "").trim(),
                employeeId: String(employeeId || "").trim(),
                reason: `Invited by verified employer ${companyLabel}`,
                status: "APPROVED",
                reviewedBy: req.user._id,
                reviewedAt: new Date()
            });
        } else {
            requestDoc.fullName = trimmedName;
            requestDoc.department = supervisorDept;
            requestDoc.designation = String(designation || requestDoc.designation || "Industry Supervisor").trim();
            requestDoc.phone = String(phone || requestDoc.phone || "").trim();
            requestDoc.employeeId = String(employeeId || requestDoc.employeeId || "").trim();
        }

        const issued = await issueFreshInvitation({
            requestDoc,
            requestType: "STAFF",
            adminUserId: req.user._id,
            nextStatus: "APPROVED",
            extraMetadata: {
                companyName: companyLabel,
                employerId: employer._id.toString(),
                department: supervisorDept
            }
        });

        await AuditEntry.create({
            actorId: req.user._id,
            action: "EMPLOYER_INDUSTRY_SUPERVISOR_INVITED",
            entityType: "Employer",
            entityId: employer._id,
            details: {
                employerId: employer._id,
                employerName: companyLabel,
                invitedEmail: normalizedEmail,
                supervisorName: trimmedName,
                emailSent: issued.emailSent
            },
            ipAddress: req.ip
        });

        return res.status(201).json({
            success: true,
            message: issued.emailSent
                ? `Activation invitation sent to ${normalizedEmail} for ${companyLabel}.`
                : `Invitation recorded for ${normalizedEmail}, but email delivery did not succeed.`,
            emailSent: issued.emailSent,
            emailDeliveryStatus: issued.emailDeliveryStatus,
            emailError: issued.emailError || undefined
        });
    } catch (error) {
        console.error("inviteCompanySupervisor error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to invite industry supervisor.",
            error: error.message
        });
    }
}

/**
 * PATCH /api/employer/supervisors/:supervisorId/assign
 * Links an unlinked active INDUSTRY_SUPERVISOR to the authenticated Employer's company.
 */
async function assignExistingSupervisorToMyCompany(req, res) {
    try {
        const employer = await findOwnedEmployer(req.user._id);
        if (!employer) {
            return res.status(404).json({
                success: false,
                message: "Employer organization profile not found for your account."
            });
        }

        const result = await assignIndustrySupervisorToCompany({
            employerId: employer._id,
            industrySupervisorId: req.params.supervisorId,
            actorId: req.user._id,
            ipAddress: req.ip,
            allowReassignBetweenCompanies: false,
            models: { User, Employer, Agreement, AuditEntry }
        });

        if (result.error) {
            return res.status(result.error.status).json({
                success: false,
                message: result.error.message
            });
        }

        return res.status(200).json({
            success: true,
            message: `Industry supervisor ${result.supervisor.name} assigned to ${result.employer.organisationName}.`,
            supervisor: result.supervisor
        });
    } catch (error) {
        console.error("assignExistingSupervisorToMyCompany error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to assign industry supervisor to company.",
            error: error.message
        });
    }
}

/**
 * DELETE /api/employer/supervisors/:supervisorId
 * Unlinks an INDUSTRY_SUPERVISOR from the authenticated Employer's company.
 */
async function unlinkSupervisorFromMyCompany(req, res) {
    try {
        const employer = await findOwnedEmployer(req.user._id);
        if (!employer) {
            return res.status(404).json({
                success: false,
                message: "Employer organization profile not found for your account."
            });
        }

        const result = await unlinkIndustrySupervisorFromCompany({
            employerId: employer._id,
            industrySupervisorId: req.params.supervisorId,
            actorId: req.user._id,
            ipAddress: req.ip,
            models: { User, Employer, Agreement, AuditEntry }
        });

        if (result.error) {
            return res.status(result.error.status).json({
                success: false,
                message: result.error.message
            });
        }

        return res.status(200).json({
            success: true,
            message: `Industry supervisor ${result.supervisorName} removed from ${result.employer.organisationName}.`
        });
    } catch (error) {
        console.error("unlinkSupervisorFromMyCompany error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to unlink industry supervisor from company.",
            error: error.message
        });
    }
}

/**
 * PATCH /api/employer/agreements/:id/assign-supervisor
 * Assigns a company-linked INDUSTRY_SUPERVISOR to one of this company's EXECUTED placements.
 */
async function assignSupervisorToMyAgreement(req, res) {
    try {
        const employer = await findOwnedEmployer(req.user._id);
        if (!employer) {
            return res.status(404).json({
                success: false,
                message: "Employer organization profile not found for your account."
            });
        }

        const result = await assignIndustrySupervisorToAgreement({
            agreementId: req.params.id,
            industrySupervisorId: req.body?.industrySupervisorId,
            actorId: req.user._id,
            ipAddress: req.ip,
            expectedEmployerId: employer._id,
            requireSameEmployer: true,
            models: { Agreement, User, AuditEntry }
        });

        if (result.error) {
            return res.status(result.error.status).json({
                success: false,
                message: result.error.message
            });
        }

        return res.status(200).json({
            success: true,
            message: `Industry supervisor ${result.supervisor.name} assigned to ${result.agreement.studentId?.name || "student"} placement.`,
            agreement: result.agreement
        });
    } catch (error) {
        console.error("assignSupervisorToMyAgreement error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to assign industry supervisor to placement.",
            error: error.message
        });
    }
}

module.exports = {
    getMyCompanySupervisors,
    inviteCompanySupervisor,
    assignExistingSupervisorToMyCompany,
    unlinkSupervisorFromMyCompany,
    assignSupervisorToMyAgreement
};
