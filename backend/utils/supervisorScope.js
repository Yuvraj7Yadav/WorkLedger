/**
 * Shared authorization helpers for Industry Supervisor scoping.
 * Prevents cross-employer data access by tying INDUSTRY_SUPERVISOR accounts
 * strictly to agreements assigned to them (industrySupervisorId) or belonging
 * to their affiliated employer (user.employerId).
 */

function extractIdString(ref) {
    if (!ref) return null;
    return ref._id ? ref._id.toString() : ref.toString();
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
    buildIndustrySupervisorAgreementQuery,
    isIndustrySupervisorAuthorizedForAgreement
};
