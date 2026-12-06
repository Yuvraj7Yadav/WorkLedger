const assert = require("assert");
const mongoose = require("mongoose");
const {
    resolveEmployerForSupervisorMeta,
    assignIndustrySupervisorToCompany,
    unlinkIndustrySupervisorFromCompany,
    assignIndustrySupervisorToAgreement
} = require("../utils/supervisorScope");

function createMockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

function makeQuery(docOrList, isArray = false) {
    const q = {
        select() { return q; },
        populate() { return q; },
        sort() { return q; },
        async lean() { return docOrList; },
        then(resolve, reject) {
            return Promise.resolve(docOrList).then(resolve, reject);
        }
    };
    if (isArray && Array.isArray(docOrList)) {
        return q;
    }
    return q;
}

async function runTests() {
    console.log("================================================================================");
    console.log("   COMPANY-LINKED INDUSTRY SUPERVISOR & PLACEMENT SCOPING TESTS");
    console.log("================================================================================");

    const infosysId = new mongoose.Types.ObjectId();
    const acmeId = new mongoose.Types.ObjectId();
    const infosysAdminId = new mongoose.Types.ObjectId();
    const supUnlinkedId = new mongoose.Types.ObjectId();
    const supAcmeId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();
    const agrInfosysId = new mongoose.Types.ObjectId();
    const agrAcmeId = new mongoose.Types.ObjectId();

    const db = {
        employers: [
            {
                _id: infosysId,
                organisationName: "Infosys",
                companyName: "Infosys",
                primaryAdminId: infosysAdminId,
                verificationStatus: "VERIFIED",
                isActive: true
            },
            {
                _id: acmeId,
                organisationName: "Acme Corp (India)+",
                companyName: "Acme Corp (India)+",
                primaryAdminId: new mongoose.Types.ObjectId(),
                verificationStatus: "VERIFIED",
                isActive: true
            }
        ],
        users: [
            {
                _id: supUnlinkedId,
                name: "Amit Verma",
                email: "amit@example.com",
                uid: "INS-000001",
                role: "INDUSTRY_SUPERVISOR",
                employerId: null,
                isActive: true,
                accountStatus: "ACTIVE",
                async save() { return this; }
            },
            {
                _id: supAcmeId,
                name: "Neha Rao",
                email: "neha@acme.com",
                uid: "INS-000002",
                role: "INDUSTRY_SUPERVISOR",
                employerId: acmeId,
                isActive: true,
                accountStatus: "ACTIVE",
                async save() { return this; }
            }
        ],
        agreements: [
            {
                _id: agrInfosysId,
                studentId,
                employerId: infosysId,
                industrySupervisorId: null,
                status: "EXECUTED",
                async save() { return this; }
            },
            {
                _id: agrAcmeId,
                studentId,
                employerId: acmeId,
                industrySupervisorId: null,
                status: "EXECUTED",
                async save() { return this; }
            }
        ],
        audits: []
    };

    const EmployerModel = {
        findById(id) {
            return makeQuery(db.employers.find((e) => String(e._id) === String(id)) || null);
        },
        findOne(query = {}) {
            if (query.primaryAdminId) {
                const match = db.employers.find((e) => String(e.primaryAdminId) === String(query.primaryAdminId)) || null;
                return makeQuery(match);
            }
            if (query.$or) {
                for (const emp of db.employers) {
                    const matched = query.$or.some((clause) => {
                        const [k, re] = Object.entries(clause)[0];
                        return re instanceof RegExp && emp[k] && re.test(emp[k]);
                    });
                    if (matched) return makeQuery(emp);
                }
            }
            return makeQuery(null);
        }
    };

    const UserModel = {
        findById(id) {
            return makeQuery(db.users.find((u) => String(u._id) === String(id)) || null);
        },
        findOne(query = {}) {
            return makeQuery(db.users.find((u) => u.email === query.email) || null);
        },
        find(query = {}) {
            const list = db.users.filter((u) => {
                if (query.role && u.role !== query.role) return false;
                if (query.employerId === null && u.employerId !== null) return false;
                if (query.employerId && String(u.employerId) !== String(query.employerId)) return false;
                return true;
            });
            return makeQuery(list, true);
        }
    };

    const AgreementModel = {
        findById(id) {
            return makeQuery(db.agreements.find((a) => String(a._id) === String(id)) || null);
        },
        async countDocuments(query = {}) {
            return db.agreements.filter((a) => {
                if (query.employerId && String(a.employerId) !== String(query.employerId)) return false;
                if (query.industrySupervisorId && String(a.industrySupervisorId) !== String(query.industrySupervisorId)) return false;
                if (query.status?.$in && !query.status.$in.includes(a.status)) return false;
                return true;
            }).length;
        }
    };

    const AuditModel = {
        async create(doc) {
            db.audits.push(doc);
            return doc;
        }
    };

    // TEST 1: resolveEmployerForSupervisorMeta handles employerId and regex-escaped companyName
    {
        const resolvedById = await resolveEmployerForSupervisorMeta({
            meta: { employerId: infosysId.toString() },
            EmployerModel
        });
        assert.strictEqual(String(resolvedById), String(infosysId), "Should resolve employer by explicit employerId");

        const resolvedByName = await resolveEmployerForSupervisorMeta({
            meta: { companyName: "  infosys " },
            EmployerModel
        });
        assert.strictEqual(String(resolvedByName), String(infosysId), "Should resolve employer by case-insensitive companyName");

        const resolvedRegexSpecial = await resolveEmployerForSupervisorMeta({
            meta: { companyName: "Acme Corp (India)+" },
            EmployerModel
        });
        assert.strictEqual(String(resolvedRegexSpecial), String(acmeId), "Should safely escape regex special chars in companyName");
        console.log("PASS 1: resolveEmployerForSupervisorMeta resolves ID & escaped company names");
    }

    // TEST 2: Employer cannot steal supervisor belonging to another company; can assign unlinked supervisor
    {
        const crossSteal = await assignIndustrySupervisorToCompany({
            employerId: infosysId,
            industrySupervisorId: supAcmeId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            allowReassignBetweenCompanies: false,
            models: { User: UserModel, Employer: EmployerModel, Agreement: AgreementModel, AuditEntry: AuditModel }
        });
        assert.strictEqual(crossSteal.error.status, 409, "Should prevent stealing another company's supervisor");

        const linked = await assignIndustrySupervisorToCompany({
            employerId: infosysId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            allowReassignBetweenCompanies: false,
            models: { User: UserModel, Employer: EmployerModel, Agreement: AgreementModel, AuditEntry: AuditModel }
        });
        assert.ok(!linked.error, "Should assign unlinked supervisor cleanly to Infosys");
        assert.strictEqual(String(linked.supervisor.employerId), String(infosysId));
        assert.strictEqual(db.audits.at(-1).action, "EMPLOYER_INDUSTRY_SUPERVISOR_ASSIGNED");

        const dup = await assignIndustrySupervisorToCompany({
            employerId: infosysId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            allowReassignBetweenCompanies: false,
            models: { User: UserModel, Employer: EmployerModel, Agreement: AgreementModel, AuditEntry: AuditModel }
        });
        assert.strictEqual(dup.error.status, 409, "Duplicate company assignment should return 409");
        console.log("PASS 2: Company assignment binds supervisor, logs audit, and blocks steals/duplicates");
    }

    // TEST 3: Agreement assignment enforces same-company boundary
    {
        const crossAgreement = await assignIndustrySupervisorToAgreement({
            agreementId: agrAcmeId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            expectedEmployerId: infosysId,
            requireSameEmployer: true,
            models: { Agreement: AgreementModel, User: UserModel, AuditEntry: AuditModel }
        });
        assert.strictEqual(crossAgreement.error.status, 403, "Employer Admin cannot assign to another company's placement");

        const crossCoordinator = await assignIndustrySupervisorToAgreement({
            agreementId: agrAcmeId,
            industrySupervisorId: supUnlinkedId, // belongs to Infosys now
            actorId: new mongoose.Types.ObjectId(),
            ipAddress: "127.0.0.1",
            requireSameEmployer: false,
            models: { Agreement: AgreementModel, User: UserModel, AuditEntry: AuditModel }
        });
        assert.strictEqual(crossCoordinator.error.status, 400, "Coordinator cannot assign Infosys supervisor to Acme placement");

        const validEmpAssign = await assignIndustrySupervisorToAgreement({
            agreementId: agrInfosysId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            expectedEmployerId: infosysId,
            requireSameEmployer: true,
            models: { Agreement: AgreementModel, User: UserModel, AuditEntry: AuditModel }
        });
        assert.ok(!validEmpAssign.error, "Employer Admin can assign their linked supervisor to their EXECUTED placement");
        assert.strictEqual(String(db.agreements[0].industrySupervisorId), String(supUnlinkedId));
        console.log("PASS 3: Agreement assignment strictly enforces company boundaries");
    }

    // TEST 4: Unlinking supervisor blocked while active EXECUTED placement exists, succeeds once cleared
    {
        const blockedUnlink = await unlinkIndustrySupervisorFromCompany({
            employerId: infosysId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            models: { User: UserModel, Employer: EmployerModel, Agreement: AgreementModel, AuditEntry: AuditModel }
        });
        assert.strictEqual(blockedUnlink.error.status, 409, "Should block unlinking while assigned to active placement");

        db.agreements[0].industrySupervisorId = null;
        const cleanUnlink = await unlinkIndustrySupervisorFromCompany({
            employerId: infosysId,
            industrySupervisorId: supUnlinkedId,
            actorId: infosysAdminId,
            ipAddress: "127.0.0.1",
            models: { User: UserModel, Employer: EmployerModel, Agreement: AgreementModel, AuditEntry: AuditModel }
        });
        assert.ok(!cleanUnlink.error, "Should unlink cleanly once no active placements rely on supervisor");
        assert.strictEqual(db.users[0].employerId, null);
        console.log("PASS 4: Unlink respects active placement guard and cleans employerId");
    }

    // TEST 5: employerSupervisorController HTTP handlers (GET + invite validation)
    {
        const userPath = require.resolve("../models/User");
        const empPath = require.resolve("../models/Employer");
        const agrPath = require.resolve("../models/Agreement");
        const auditPath = require.resolve("../models/AuditEntry");
        const reqPath = require.resolve("../models/StaffAccessRequest");
        const invPath = require.resolve("../models/AccountInvitation");
        const adminCtrlPath = require.resolve("../controllers/adminAccessRequestController");
        const ctrlPath = require.resolve("../controllers/employerSupervisorController");

        require.cache[userPath] = { exports: UserModel };
        require.cache[empPath] = { exports: EmployerModel };
        require.cache[agrPath] = { exports: AgreementModel };
        require.cache[auditPath] = { exports: AuditModel };
        require.cache[reqPath] = {
            exports: {
                findOne() { return makeQuery(null); },
                async create(d) { return { _id: new mongoose.Types.ObjectId(), ...d, async save() { return this; } }; }
            }
        };
        require.cache[invPath] = {
            exports: {
                find() { return makeQuery([], true); }
            }
        };
        let capturedExtraMeta = null;
        require.cache[adminCtrlPath] = {
            exports: {
                async issueFreshInvitation(args) {
                    capturedExtraMeta = args.extraMetadata;
                    return { invitation: { _id: new mongoose.Types.ObjectId() }, emailSent: true, emailDeliveryStatus: "SENT" };
                }
            }
        };
        delete require.cache[ctrlPath];
        const controller = require("../controllers/employerSupervisorController");

        const resGet = createMockRes();
        await controller.getMyCompanySupervisors({ user: { _id: infosysAdminId } }, resGet);
        assert.strictEqual(resGet.statusCode, 200);
        assert.strictEqual(resGet.body.employer.organisationName, "Infosys");
        assert.strictEqual(resGet.body.availableSupervisors.length, 1);

        const resInvite = createMockRes();
        await controller.inviteCompanySupervisor({
            user: { _id: infosysAdminId },
            ip: "127.0.0.1",
            body: { fullName: "Priya Nair", email: "priya.nair@infosys.com", designation: "Tech Lead" }
        }, resInvite);
        assert.strictEqual(resInvite.statusCode, 201);
        assert.strictEqual(capturedExtraMeta.employerId, infosysId.toString());
        assert.strictEqual(capturedExtraMeta.companyName, "Infosys");
        console.log("PASS 5: employerSupervisorController lists company supervisors & tags invites with employerId");
    }

    console.log("ALL 5 TESTS PASSED");
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
