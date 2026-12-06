const mongoose = require("mongoose");

/**
 * Shared authorization and assignment helpers for Industry Supervisor scoping.
 * Prevents cross-employer data access by tying INDUSTRY_SUPERVISOR accounts
 * strictly to agreements assigned to them (industrySupervisorId) or belonging
 * to their affiliated employer (user.employerId).
 */

function extractIdString(ref) {
    if (!ref) return null;
    return ref._id ? ref._id.toString() : ref.toString();
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolves the affiliated Employer ObjectId for an Industry Supervisor during activation.
 * Prefers an explicit metadata.employerId, then falls back to an exact case-insensitive
 * organisation/company name match when present.
 */
async function resolveEmployerForSupervisorMeta({ meta = {}, EmployerModel }) {
    if (!EmployerModel) return null;

    if (meta.employerId && mongoose.Types.ObjectId.isValid(String(meta.employerId))) {
        const directMatch = await EmployerModel.findById(meta.employerId).select("_id").lean();
        if (directMatch?._id) return directMatch._id;
    }

    const candidateNames = [meta.companyName, meta.department]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter((v) => v && v.toLowerCase() !== "partner organization");

    for (const candidate of candidateNames) {
        const pattern = new RegExp(`^${escapeRegex(candidate)}$`, "i");
        const matched = await EmployerModel.findOne({
            $or: [{ organisationName: pattern }, { companyName: pattern }]
        })
            .select("_id")
            .lean();
        if (matched?._id) return matched._id;
    }

    return null;
}

/**
 * Validates that a target user exists and is an active INDUSTRY_SUPERVISOR.
 */
async function validateActiveIndustrySupervisor({ supervisorId, UserModel }) {
    if (!supervisorId || !mongoose.Types.ObjectId.isValid(String(supervisorId))) {
        return {
            error: {
                status: 400,
                message: "Validation Error: Valid industrySupervisorId is required."
            }
        };
    }

    const supervisor = await UserModel.findById(supervisorId);
    if (!supervisor) {
        return {
            error: {
                status: 404,
                message: "Industry supervisor user not found."
            }
        };
    }

    if (supervisor.role !== "INDUSTRY_SUPERVISOR") {
        return {
            error: {
                status: 400,
                message: `Selected user (${supervisor.name}) does not have the INDUSTRY_SUPERVISOR role.`
            }
        };
    }

    if (
        !supervisor.isActive ||
        ["PENDING_APPROVAL", "SUSPENDED", "REJECTED"].includes(supervisor.accountStatus)
    ) {
        return {
            error: {
                status: 400,
                message: "Cannot assign an inactive or unapproved Industry Supervisor account."
            }
        };
    }

    return { supervisor };
}

/**
 * Links an active INDUSTRY_SUPERVISOR user directly to an Employer company record.
 */
async function assignIndustrySupervisorToCompany({
    employerId,
    industrySupervisorId,
    actorId,
    ipAddress,
    allowReassignBetweenCompanies = false,
    models
}) {
    const { User, Employer, Agreement, AuditEntry } = models;

    if (!employerId || !mongoose.Types.ObjectId.isValid(String(employerId))) {
        return { error: { status: 400, message: "Invalid employer ID format." } };
    }

    const employer = await Employer.findById(employerId);
    if (!employer || employer.isActive === false) {
        return { error: { status: 404, message: "Employer organization not found or inactive." } };
    }

    const validation = await validateActiveIndustrySupervisor({
        supervisorId: industrySupervisorId,
        UserModel: User
    });
    if (validation.error) return validation;

    const { supervisor } = validation;
    const previousEmployerId = extractIdString(supervisor.employerId);
    const targetEmployerIdStr = employer._id.toString();

    if (previousEmployerId && previousEmployerId === targetEmployerIdStr) {
        return {
            error: {
                status: 409,
                message: `Industry supervisor ${supervisor.name} is already linked to ${employer.organisationName}.`
            }
        };
    }

    if (previousEmployerId && previousEmployerId !== targetEmployerIdStr) {
        if (!allowReassignBetweenCompanies) {
            return {
                error: {
                    status: 409,
                    message: `Industry supervisor ${supervisor.name} is already assigned to another company.`
                }
            };
        }

        const activePlacementsCount = await Agreement.countDocuments({
            employerId: supervisor.employerId,
            industrySupervisorId: supervisor._id,
            status: { $in: ["DRAFT", "PENDING_SIGNATURE", "EXECUTED"] }
        });

        if (activePlacementsCount > 0) {
            return {
                error: {
                    status: 409,
                    message: `Cannot move ${supervisor.name}: they are actively assigned to ${activePlacementsCount} placement agreement(s) at their current company.`
                }
            };
        }
    }

    supervisor.employerId = employer._id;
    await supervisor.save();

    await AuditEntry.create({
        actorId,
        action: "EMPLOYER_INDUSTRY_SUPERVISOR_ASSIGNED",
        entityType: "Employer",
        entityId: employer._id,
        details: {
            previousEmployerId,
            employerId: employer._id,
            employerName: employer.organisationName,
            supervisorId: supervisor._id,
            supervisorName: supervisor.name,
            supervisorUid: supervisor.uid || null
        },
        ipAddress
    });

    const populatedSupervisor = await User.findById(supervisor._id)
        .select("_id name email uid department employerId isActive accountStatus")
        .populate("employerId", "organisationName companyName")
        .lean();

    return { employer, supervisor: populatedSupervisor };
}

/**
 * Unlinks an INDUSTRY_SUPERVISOR user from an Employer company when no active placements depend on them.
 */
async function unlinkIndustrySupervisorFromCompany({
    employerId,
    industrySupervisorId,
    actorId,
    ipAddress,
    models
}) {
    const { User, Employer, Agreement, AuditEntry } = models;

    if (
        !employerId ||
        !mongoose.Types.ObjectId.isValid(String(employerId)) ||
        !industrySupervisorId ||
        !mongoose.Types.ObjectId.isValid(String(industrySupervisorId))
    ) {
        return { error: { status: 400, message: "Invalid employer or supervisor ID format." } };
    }

    const [employer, supervisor] = await Promise.all([
        Employer.findById(employerId).select("_id organisationName"),
        User.findById(industrySupervisorId)
    ]);

    if (!employer) {
        return { error: { status: 404, message: "Employer organization not found." } };
    }
    if (!supervisor || supervisor.role !== "INDUSTRY_SUPERVISOR") {
        return { error: { status: 404, message: "Industry supervisor not found." } };
    }

    const currentEmployerId = extractIdString(supervisor.employerId);
    if (!currentEmployerId || currentEmployerId !== employer._id.toString()) {
        return {
            error: {
                status: 400,
                message: `${supervisor.name} is not currently linked to ${employer.organisationName}.`
            }
        };
    }

    const activePlacementsCount = await Agreement.countDocuments({
        employerId: employer._id,
        industrySupervisorId: supervisor._id,
        status: { $in: ["DRAFT", "PENDING_SIGNATURE", "EXECUTED"] }
    });

    if (activePlacementsCount > 0) {
        return {
            error: {
                status: 409,
                message: `Cannot unlink ${supervisor.name}: they are currently assigned to ${activePlacementsCount} active placement agreement(s) for ${employer.organisationName}.`
            }
        };
    }

    supervisor.employerId = null;
    await supervisor.save();

    await AuditEntry.create({
        actorId,
        action: "EMPLOYER_INDUSTRY_SUPERVISOR_UNASSIGNED",
        entityType: "Employer",
        entityId: employer._id,
        details: {
            employerId: employer._id,
            employerName: employer.organisationName,
            supervisorId: supervisor._id,
            supervisorName: supervisor.name,
            supervisorUid: supervisor.uid || null
        },
        ipAddress
    });

    return { employer, supervisorId: supervisor._id, supervisorName: supervisor.name };
}

/**
 * Assigns an active INDUSTRY_SUPERVISOR to an EXECUTED placement Agreement,
 * enforcing employer scoping boundaries.
 */
async function assignIndustrySupervisorToAgreement({
    agreementId,
    industrySupervisorId,
    actorId,
    ipAddress,
    expectedEmployerId = null,
    requireSameEmployer = false,
    models
}) {
    const { Agreement, User, AuditEntry } = models;

    if (!industrySupervisorId) {
        return { error: { status: 400, message: "Validation Error: industrySupervisorId is required." } };
    }

    if (
        !mongoose.Types.ObjectId.isValid(String(agreementId)) ||
        !mongoose.Types.ObjectId.isValid(String(industrySupervisorId))
    ) {
        return { error: { status: 400, message: "Invalid ID format for agreement or industry supervisor." } };
    }

    const agreement = await Agreement.findById(agreementId);
    if (!agreement) {
        return { error: { status: 404, message: "Agreement not found." } };
    }

    if (expectedEmployerId && agreement.employerId.toString() !== expectedEmployerId.toString()) {
        return {
            error: {
                status: 403,
                message: "Forbidden: You can only assign supervisors to your own company's placement agreements."
            }
        };
    }

    if (agreement.status !== "EXECUTED") {
        return {
            error: {
                status: 400,
                message: `Industry supervisor can only be assigned to an EXECUTED placement agreement (current status: '${agreement.status}').`
            }
        };
    }

    const validation = await validateActiveIndustrySupervisor({
        supervisorId: industrySupervisorId,
        UserModel: User
    });
    if (validation.error) return validation;

    const { supervisor } = validation;
    const supervisorEmployerId = extractIdString(supervisor.employerId);
    const agreementEmployerId = extractIdString(agreement.employerId);

    if (requireSameEmployer && (!supervisorEmployerId || supervisorEmployerId !== agreementEmployerId)) {
        return {
            error: {
                status: 403,
                message: `Industry supervisor ${supervisor.name} must belong to your company before assigning them to an intern.`
            }
        };
    }

    if (supervisorEmployerId && supervisorEmployerId !== agreementEmployerId) {
        return {
            error: {
                status: 400,
                message: `Industry supervisor ${supervisor.name} is linked to a different company.`
            }
        };
    }

    const previousIndustrySupervisorId = agreement.industrySupervisorId || null;
    if (
        previousIndustrySupervisorId &&
        previousIndustrySupervisorId.toString() === supervisor._id.toString()
    ) {
        return {
            error: {
                status: 409,
                message: `Industry supervisor ${supervisor.name} is already assigned to this placement agreement.`
            }
        };
    }

    agreement.industrySupervisorId = supervisor._id;
    await agreement.save();

    await AuditEntry.create({
        actorId,
        action: "INDUSTRY_SUPERVISOR_ASSIGNED",
        entityType: "Agreement",
        entityId: agreement._id,
        details: {
            previousIndustrySupervisorId,
            assignedIndustrySupervisorId: supervisor._id,
            supervisorName: supervisor.name,
            supervisorUid: supervisor.uid || null,
            studentId: agreement.studentId,
            employerId: agreement.employerId
        },
        ipAddress
    });

    const populatedAgreement = await Agreement.findById(agreement._id)
        .populate("studentId", "name email studentId universityId department")
        .populate("employerId", "organisationName companyName name contactEmail")
        .populate("facultySupervisorId", "name email department")
        .populate("industrySupervisorId", "name email uid department employerId");

    return { agreement: populatedAgreement, supervisor };
}

/**
 * Builds a MongoDB query for Agreement documents accessible to an INDUSTRY_SUPERVISOR.
 * Returns an impossible match filter if the supervisor has neither an employerId nor explicit assignments.
 */
function buildIndustrySupervisorAgreementQuery(user) {
    if (!user?._id) {
        return { _id: null };
    }
    const clauses = [{ industrySupervisorId: user._id }];
    if (user.employerId) {
        clauses.push({
            employerId: user.employerId,
            $or: [
                { industrySupervisorId: null },
                { industrySupervisorId: { $exists: false } },
                { industrySupervisorId: user._id }
            ]
        });
    }
    return { $or: clauses };
}

/**
 * Checks whether an INDUSTRY_SUPERVISOR is authorized to view/act on a specific Agreement.
 */
function isIndustrySupervisorAuthorizedForAgreement(user, agreement) {
    if (!user?._id || !agreement) return false;
    const userIdStr = user._id.toString();
    const assignedSupId = extractIdString(agreement.industrySupervisorId);

    if (assignedSupId) {
        return assignedSupId === userIdStr;
    }

    const userEmployerId = extractIdString(user.employerId);
    const agreementEmployerId = extractIdString(agreement.employerId);
    return Boolean(userEmployerId && agreementEmployerId && userEmployerId === agreementEmployerId);
}

module.exports = {
    resolveEmployerForSupervisorMeta,
    validateActiveIndustrySupervisor,
    assignIndustrySupervisorToCompany,
    unlinkIndustrySupervisorFromCompany,
    assignIndustrySupervisorToAgreement,
    buildIndustrySupervisorAgreementQuery,
    isIndustrySupervisorAuthorizedForAgreement
};
